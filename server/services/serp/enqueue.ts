import { createId } from "@paralleldrive/cuid2";

import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import { DEFAULT_SERP_DEPTH } from "#server/services/serp/constants";
import {
  ProviderError,
  allTasksRefusedError,
} from "#server/services/provider/errors";
import {
  recordPostedSerpTasks,
  recordUnconfirmedSerpTasks,
} from "#server/services/provider/task-ledger";
import { hasSerpOperator } from "~~/shared/utils/serp-cost-estimate";
import {
  createSkipCollector,
  planRankCheckBatch,
  type RankCheckBatchPlan,
} from "./enqueue-spend";
import { deferToFollowUp, type FollowUpOptions } from "./follow-up";
import { isSerpKeywordDue } from "~~/shared/utils/serp-fetch-frequency";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";

import type {
  SerpFetchInput,
  SerpTaskPost,
} from "#server/workers/lib/serp/provider";
import type { SerpKeywordRow } from "#server/repositories/serp-keyword.repo";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpEnqueue");

const DEFAULT_DEPTH = DEFAULT_SERP_DEPTH;
const BATCH_SIZE = 100;

export type SerpEnqueueResult = {
  /** Units the provider accepted AND returned a task id for. */
  enqueued: number;
  /** Units skipped because an earlier task for them is still open. */
  skippedInFlight: number;
  /**
   * The third outcome. DataForSEO can accept a batch and return no task id
   * for an entry; such a unit was previously counted in `enqueued` and had
   * its `lastEnqueuedAt` stamped, which is the cadence gate — so it was at
   * once invisible to the reconcile sweep (no `serp_task_log` row to find)
   * and ineligible for re-enqueue until its next window. The keyword stopped
   * being measured while every counter still added up.
   */
  droppedNoTaskId: number;
  /**
   * Units not posted because every project that tracks them was over its
   * limit, or an instance limit held (RANKH-43). They are not stamped, so the
   * first run that fits posts them; the reason is stored in `spend_skips`.
   */
  skippedSpendLimit: number;
  /**
   * Units of a batch that got no answer and may have been billed. They are
   * booked at the estimate and stamped; the reconcile sweep imports their tasks
   * when they turn up and clears the stamp after a day when they never do.
   */
  unconfirmed: number;
  /**
   * Units of the batches that were not tried after such a failure, handed to a
   * delayed follow-up job with their ids. Zero when the follow-up limit is
   * reached or the job could not be scheduled: those units are not stamped, so
   * the next scheduled run takes them.
   */
  deferred: number;
};

const NOTHING_DONE = {
  enqueued: 0,
  skippedInFlight: 0,
  droppedNoTaskId: 0,
  skippedSpendLimit: 0,
  unconfirmed: 0,
  deferred: 0,
} as const;

/**
 * Dispatch DataForSEO standard tasks for the technical keyword units. Moved
 * verbatim (Sub-project 5, workers-onto-service-layer) from
 * server/workers/processors/serp-enqueue.ts's `processSerpEnqueue` — the
 * adapter now just unwraps the BullMQ job payload and calls this. Works on a
 * specific set (first measurement on add and retries — enqueued regardless of
 * frequency and of the admin `active` flag) or all measurable units due today
 * per their fetch_frequency (daily cron). The fetch unit is serp_keywords — one
 * task per unit, fanned to every project.
 *
 * Both branches only take units that some project actively tracks (see
 * `activeTrackingExists`): pausing the last tracking of a unit stops its
 * queries, including retries that were queued before the pause, and a unit
 * whose projects were deleted is not measured any more. The cron branch also
 * honours the admin pause.
 */
export async function enqueueSerpTasks(
  serpKeywordIds?: number[],
  followUpOptions: FollowUpOptions = {},
): Promise<SerpEnqueueResult> {
  const explicitIds =
    Array.isArray(serpKeywordIds) && serpKeywordIds.length > 0;

  const allRows: SerpKeywordRow[] = explicitIds
    ? await serpKeywordRepo.findMeasurableByIds(serpKeywordIds)
    : await serpKeywordRepo.findAllMeasurable();

  const now = new Date();
  const rows = explicitIds
    ? allRows
    : allRows.filter((row) =>
        isSerpKeywordDue({
          fetchFrequency:
            row.fetchFrequency === "low" || row.fetchFrequency === "high"
              ? row.fetchFrequency
              : "medium",
          lastEnqueuedAt: row.lastEnqueuedAt,
          now,
        }),
      );

  if (rows.length === 0) return { ...NOTHING_DONE };

  // In-flight dedup: skip units that already have an open task (posted, not
  // yet retrieved, not abandoned). Without this a manual/first-measurement
  // enqueue colliding with the daily cron double-posts task_post for the same
  // unit and pays DataForSEO twice — the serp_task_log unique index only
  // dedups identical provider task ids, not two independent posts for one
  // unit. A genuinely stuck task is released for re-enqueue once the reconcile
  // sweep marks it abandoned (3-day give-up window), so no time bound is
  // needed here — presence of an open row is a clean "in flight" signal.
  const candidateIds = rows.map((row) => row.id);
  const openTasks = await serpTaskLogRepo.findOpenSerpKeywordIds(candidateIds);
  const inFlightIds = new Set(openTasks.map((task) => task.serpKeywordId));
  const enqueueableRows = rows.filter((row) => !inFlightIds.has(row.id));
  const skippedInFlight = rows.length - enqueueableRows.length;

  if (enqueueableRows.length === 0) return { ...NOTHING_DONE, skippedInFlight };

  const runCuid = createId();
  const provider = new DataForSeoSerpProvider();

  const inputs: SerpFetchInput[] = enqueueableRows.map((row) => ({
    keyword: row.normalizedKeyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    device: row.device === "mobile" ? "mobile" : "desktop",
    depth: DEFAULT_DEPTH,
    tag: `${runCuid}:${row.id}`,
  }));

  let enqueued = 0;
  let unconfirmed = 0;
  let deferred = 0;
  // Units the provider accepted but returned no task id for. They are neither
  // enqueued nor skipped, and before this they were counted as enqueued and
  // stamped as enqueued anyway — see the return value's doc comment.
  const droppedIds: number[] = [];
  // Ids of the batches a failed one left untried; set when the run stops early.
  let untriedIds: number[] = [];
  // Tasks the provider answered for, and the status codes of the refused ones.
  let answered = 0;
  const refusedCodes: number[] = [];

  const skips = createSkipCollector();

  try {
    for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
      const batch = inputs.slice(i, i + BATCH_SIZE);
      // Hold the batch against the limits before anything is posted. A unit
      // that nobody can pay for stays out and is not stamped below.
      const plan = await planRankCheckBatch(batch, skips);
      try {
        if (plan.postable.length === 0) continue;
        // The days a project may not see are written before the post, so a
        // crash after it can never expose a result the project did not pay for.
        await plan.withhold(new Date());

        let results: SerpTaskPost[];
        try {
          results = await provider.enqueue(plan.postable);
        } catch (error) {
          if (!(error instanceof ProviderError && error.possiblyBilled)) {
            throw error;
          }
          // No answer, but the provider may have taken the tasks and billed
          // them. Count the money and stamp the units so nothing posts them
          // again. The run does not go on with the next batch: in an outage
          // every batch would time out, be booked and be stamped. What it did
          // not try goes to a delayed follow-up with explicit ids instead.
          await recordUnconfirmedBatch(plan);
          unconfirmed += plan.postable.length;
          untriedIds = idsOf(inputs.slice(i + BATCH_SIZE));
          log.warn(
            {
              err: error,
              unconfirmed: plan.postable.length,
              untried: untriedIds.length,
            },
            "a SERP batch got no answer; stopping the run and deferring the rest",
          );
          break;
        }
        if (results.some((result) => result.providerTaskId !== null)) {
          // From here on the money is spent. The reservations are only given
          // back once the ledger says what was recorded (`plan.settle`).
          plan.markPosted();
        }

        const outcomes = plan.postable.map((input, index) => ({
          serpKeywordId: Number(input.tag.split(":")[1]),
          providerTaskId: results[index]?.providerTaskId ?? null,
          costUsd: results[index]?.costUsd ?? null,
          hasOperator: hasSerpOperator(input.keyword),
          depth: input.depth,
        }));

        const logRows = outcomes.filter(
          (
            row,
          ): row is typeof row & {
            serpKeywordId: number;
            providerTaskId: string;
          } =>
            row.providerTaskId !== null && Number.isFinite(row.serpKeywordId),
        );
        try {
          if (logRows.length > 0) {
            await recordPostedBatch(plan, logRows);
          }
        } finally {
          // Stamp per batch, right after it was posted and whatever the
          // bookkeeping did: the tasks are paid for, so no later attempt may
          // post these units again. A later batch that throws must not leave
          // them due either.
          await stampUnits(logRows.map((row) => row.serpKeywordId));
        }

        for (const outcome of outcomes) {
          if (
            outcome.providerTaskId === null &&
            Number.isFinite(outcome.serpKeywordId)
          ) {
            droppedIds.push(outcome.serpKeywordId);
          }
        }
        enqueued += logRows.length;

        const rejected = results.flatMap((result) =>
          result.rejectedStatusCode === undefined
            ? []
            : [result.rejectedStatusCode],
        );
        answered += plan.postable.length;
        refusedCodes.push(...rejected);
        if (rejected.length > 0) {
          // A task the provider refused inside an answer that was otherwise
          // fine (an empty balance is 40210). Not logged, not charged, not
          // stamped: the unit stays due and the next run tries it again.
          log.warn(
            { rejected: rejected.length, statusCodes: [...new Set(rejected)] },
            "the provider refused tasks of a posted batch",
          );
        }
      } finally {
        await plan.finish();
      }
    }
  } finally {
    // Also when the run fails: the skips of the batches that were held back
    // before it stopped must not be lost.
    await skips.flush(new Date());
  }

  // Every task of the run refused (empty balance, no access): nothing was
  // billed, charged or stamped. The run must not look successful; it fails so
  // the queue retries it, like any other failed run.
  if (unconfirmed === 0 && answered > 0 && refusedCodes.length === answered) {
    throw allTasksRefusedError(refusedCodes);
  }

  if (untriedIds.length > 0) {
    deferred = await deferToFollowUp(
      "serp-enqueue",
      untriedIds,
      followUpOptions,
    );
  }

  if (droppedIds.length > 0) {
    log.warn(
      { dropped: droppedIds.length, unitIds: droppedIds },
      "units got no provider task id and were left un-stamped for re-enqueue",
    );
  }

  return {
    enqueued,
    skippedInFlight,
    droppedNoTaskId: droppedIds.length,
    skippedSpendLimit: skips.unitsSkipped,
    unconfirmed,
    deferred,
  };
}

const idsOf = (inputs: readonly SerpFetchInput[]): number[] =>
  inputs
    .map((input) => Number(input.tag.split(":")[1]))
    .filter((id) => Number.isFinite(id));

async function stampUnits(unitIds: number[]): Promise<void> {
  if (unitIds.length === 0) return;
  try {
    await serpKeywordRepo.updateLastEnqueuedAtByIds(unitIds, new Date());
  } catch (error) {
    log.error({ err: error, unitIds }, "posted units not stamped");
  }
}

/**
 * The tasks of a batch are posted and billed: the log rows, one ledger entry
 * with the provider's cost per task, and a charge for every project that pays
 * for the unit (the ones within their limit). The batch's reservations settle
 * in the same transaction. When something could not be written, the
 * reservations stay open (they expire on their own) instead of being released
 * as if nothing was spent.
 *
 * Never throws and is never retried: the batch was paid for, and a second post
 * would pay for it again. A log row that could not be written only costs the
 * result its row in the open list; the tasks_ready sweep imports it by its tag.
 */
async function recordPostedBatch(
  plan: RankCheckBatchPlan,
  logRows: {
    serpKeywordId: number;
    providerTaskId: string;
    costUsd: number | null;
    hasOperator: boolean;
    depth: number;
  }[],
): Promise<void> {
  try {
    // A retried BullMQ job could re-enqueue the same provider task; the unique
    // index on provider_task_id would otherwise throw and abort the whole job.
    await serpTaskLogRepo.insertLogRowsIgnoringDuplicates(
      logRows.map((row) => ({
        serpKeywordId: row.serpKeywordId,
        providerTaskId: row.providerTaskId,
        costUsd: row.costUsd,
      })),
    );
  } catch (error) {
    log.error(
      { err: error, tasks: logRows.length },
      "task log rows of a posted batch could not be written; the ledger and the stamp are still written and the batch is not posted again",
    );
  }
  const ledger = await recordPostedSerpTasks(
    logRows.map((row) => ({
      providerTaskId: row.providerTaskId,
      costUsd: row.costUsd,
      serpKeywordId: row.serpKeywordId,
      hasOperator: row.hasOperator,
      // One instance depth for every project until RANKH-46.
      depthForProject: () => row.depth,
    })),
    plan.payingProjects,
    plan.settle,
  );
  if (ledger.complete) {
    // The projects that were charged see the day, even when an earlier check
    // of the same day had withheld it from them.
    await plan.charged(
      logRows.map((row) => row.serpKeywordId),
      new Date(),
    );
  } else {
    log.error(
      { tasks: logRows.length },
      "posted tasks are not fully in the cost ledger; reservations kept until they expire",
    );
  }
}

/**
 * A batch whose answer never came back may be posted and billed. Stamps its
 * units (so no run posts them a second time) and puts the expected cost into
 * the books, settling the batch's reservations with it. The projects that pay
 * for the units are charged, so the days withheld for them before the post are
 * shown again. Never throws.
 */
async function recordUnconfirmedBatch(plan: RankCheckBatchPlan): Promise<void> {
  plan.markPosted();
  const unitIds = idsOf(plan.postable);
  await stampUnits(unitIds);
  const ledger = await recordUnconfirmedSerpTasks(
    plan.postable.map((input) => ({
      serpKeywordId: Number(input.tag.split(":")[1]),
      hasOperator: hasSerpOperator(input.keyword),
      depthForProject: () => input.depth,
    })),
    plan.payingProjects,
    plan.settle,
  );
  if (ledger.complete) {
    try {
      await plan.charged(unitIds, new Date());
    } catch (error) {
      log.error(
        { err: error, unitIds },
        "unconfirmed batch not marked charged",
      );
    }
  }
}
