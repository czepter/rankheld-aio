import { createId } from "@paralleldrive/cuid2";

import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import {
  ProviderError,
  allTasksRefusedError,
} from "#server/services/provider/errors";
import { inTransaction } from "#server/repositories/transaction.repo";
import {
  recordPostedSerpTasks,
  recordUnconfirmedSerpTasks,
} from "#server/services/provider/task-ledger";
import { hasSerpOperator } from "~~/shared/utils/serp-cost-estimate";
import {
  createSkipCollector,
  planRankCheckBatch,
  type RankCheckBatchPlan,
  type SkipCollector,
} from "./enqueue-spend";
import { instanceSerpDepth } from "./depth";
import { filterUnitsNeedingFirstMeasurement } from "./first-measurement";
import { deferToFollowUp, type FollowUpOptions } from "./follow-up";
import {
  isSerpKeywordDue,
  wasEnqueuedToday,
} from "~~/shared/utils/serp-fetch-frequency";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";

import type {
  SerpFetchInput,
  SerpTaskPost,
} from "#server/workers/lib/serp/provider";
import type { SerpKeywordRow } from "#server/repositories/serp-keyword.repo";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpEnqueue");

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

export type EnqueueOptions = FollowUpOptions & {
  /**
   * Collects the units the spend limits held back. Passed by a caller that
   * needs their ids even when the run fails (the same-day catch-up).
   */
  skips?: SkipCollector;
  /**
   * Hand the batches a failed one left untried to a delayed follow-up job.
   * Default true. The catch-up turns it off: its own next run comes within the
   * hour and takes those units, without a second chain of jobs.
   */
  followUps?: boolean;
  /**
   * Set only by the on-add first-measurement path (never by retries or
   * scheduled runs). Units that already have a complete or short-list
   * measurement today (UTC) at `>= serpDepthOfProject(projectId)` are skipped
   * so adding a shared keyword does not post a duplicate paid task.
   */
  firstMeasurementForProjectId?: number;
};

/**
 * Whether a scheduled run (the daily one or the same-day catch-up) posts this
 * unit now: not paused by an admin, not posted yet in the current UTC day, and
 * due by its cadence. One rule for both, so the catch-up looks for exactly the
 * units the daily run should have posted.
 */
export function isDueForScheduledRun(
  row: Pick<SerpKeywordRow, "active" | "lastEnqueuedAt" | "fetchFrequency">,
  now: Date,
): boolean {
  return (
    row.active &&
    !wasEnqueuedToday(row.lastEnqueuedAt, now) &&
    isSerpKeywordDue({
      fetchFrequency:
        row.fetchFrequency === "low" || row.fetchFrequency === "high"
          ? row.fetchFrequency
          : "medium",
      lastEnqueuedAt: row.lastEnqueuedAt,
      now,
    })
  );
}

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
 * The daily run, the follow-up of a run that stopped early and the same-day
 * catch-up (catch-up.ts) never post a unit twice in one UTC day: they skip
 * units stamped today and claim the rest before posting. A follow-up also honours the admin pause and, unless it continues a
 * run asked for by id, the cadence.
 *
 * Both branches only take units that some project actively tracks (see
 * `activeTrackingExists`): pausing the last tracking of a unit stops its
 * queries, including retries that were queued before the pause, and a unit
 * whose projects were deleted is not measured any more. The cron branch also
 * honours the admin pause.
 */
export async function enqueueSerpTasks(
  serpKeywordIds?: number[],
  options: EnqueueOptions = {},
): Promise<SerpEnqueueResult> {
  const {
    skips: callerSkips,
    followUps = true,
    firstMeasurementForProjectId,
    ...followUpOptions
  } = options;
  const explicitIds =
    Array.isArray(serpKeywordIds) && serpKeywordIds.length > 0;

  const allRows: SerpKeywordRow[] = explicitIds
    ? await serpKeywordRepo.findMeasurableByIds(serpKeywordIds)
    : await serpKeywordRepo.findAllMeasurable();

  const now = new Date();
  // Asked for by id and not a follow-up: a first measurement or a retry, which
  // goes out as asked. Everything else is scheduled work.
  const scheduled = !explicitIds || (followUpOptions.followUp ?? 0) > 0;
  const requested = !scheduled || followUpOptions.requested === true;
  const rows = !scheduled
    ? allRows
    : allRows.filter((row) =>
        explicitIds && requested
          ? row.active && !wasEnqueuedToday(row.lastEnqueuedAt, now)
          : isDueForScheduledRun(row, now),
      );

  if (rows.length === 0) return { ...NOTHING_DONE };

  // First-measurement same-day dedup: when a project starts tracking a shared
  // unit that already has today's complete (or short-list) measurement at
  // >= this project's required depth, skip posting a duplicate paid task.
  // Retries (no `firstMeasurementForProjectId`) and follow-ups (`scheduled`)
  // are untouched.
  let candidateRows = rows;
  if (!scheduled && firstMeasurementForProjectId !== undefined) {
    const neededIds = new Set(
      await filterUnitsNeedingFirstMeasurement(
        firstMeasurementForProjectId,
        candidateRows.map((row) => row.id),
        now,
      ),
    );
    candidateRows = candidateRows.filter((row) => neededIds.has(row.id));
    if (candidateRows.length === 0) return { ...NOTHING_DONE };
  }

  // In-flight dedup: skip units that already have an open task (posted, not
  // yet retrieved, not abandoned). Without this a manual/first-measurement
  // enqueue colliding with the daily cron double-posts task_post for the same
  // unit and pays DataForSEO twice — the serp_task_log unique index only
  // dedups identical provider task ids, not two independent posts for one
  // unit. A genuinely stuck task is released for re-enqueue once the reconcile
  // sweep marks it abandoned (3-day give-up window), so no time bound is
  // needed here — presence of an open row is a clean "in flight" signal.
  const candidateIds = candidateRows.map((row) => row.id);
  const openTasks = await serpTaskLogRepo.findOpenSerpKeywordIds(candidateIds);
  const inFlightIds = new Set(openTasks.map((task) => task.serpKeywordId));
  const enqueueableRows = candidateRows.filter(
    (row) => !inFlightIds.has(row.id),
  );
  let skippedInFlight = candidateRows.length - enqueueableRows.length;

  if (enqueueableRows.length === 0) return { ...NOTHING_DONE, skippedInFlight };

  const runCuid = createId();
  const provider = new DataForSeoSerpProvider();

  const inputs: SerpFetchInput[] = enqueueableRows.map((row) => ({
    keyword: row.normalizedKeyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    device: row.device === "mobile" ? "mobile" : "desktop",
    // A placeholder: `planRankCheckBatch` sets the depth that is posted, from
    // the accounts that pay for the unit.
    depth: instanceSerpDepth(),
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

  const skips = callerSkips ?? createSkipCollector();
  const stampBefore = new Map(
    enqueueableRows.map((row) => [row.id, row.lastEnqueuedAt]),
  );

  try {
    for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
      const slice = inputs.slice(i, i + BATCH_SIZE);
      // The stamp of this batch, taken before anything is sent: a result that
      // is imported while the post still waits for its answer is newer than it.
      const postedAt = new Date();
      // Claim and reservation commit together: a stamped unit leaves the
      // planned rankings an account cap keeps free, so its reservation has to
      // be visible by then. A failure here rolls the claim back.
      const { claimed, batch, plan } = await inTransaction(async () => {
        const claimed = scheduled
          ? new Set(await serpKeywordRepo.claimForPost(idsOf(slice), postedAt))
          : null;
        const batch = claimed
          ? slice.filter((input) => claimed.has(unitIdOf(input)))
          : slice;
        // Hold the batch against the limits before anything is posted. A unit
        // that nobody can pay for stays out and is not stamped below.
        const plan =
          batch.length === 0
            ? null
            : await planRankCheckBatch(batch, skips, { requested });
        return { claimed, batch, plan };
      });
      // Another run took the rest of the slice in the meantime.
      skippedInFlight += slice.length - batch.length;
      /** Claimed units that keep their stamp: they were, or may have been, posted. */
      const kept = new Set<number>();
      try {
        try {
          if (!plan || plan.postable.length === 0) continue;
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
            for (const id of idsOf(plan.postable)) kept.add(id);
            await recordUnconfirmedBatch(plan, postedAt);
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

          for (const outcome of outcomes) {
            if (outcome.providerTaskId !== null) {
              kept.add(outcome.serpKeywordId);
            }
          }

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
            await stampUnits(
              logRows.map((row) => row.serpKeywordId),
              postedAt,
            );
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
              {
                rejected: rejected.length,
                statusCodes: [...new Set(rejected)],
              },
              "the provider refused tasks of a posted batch",
            );
          }
        } finally {
          // Claims first: a unit is planned again before its money is freed.
          if (claimed) {
            await releaseUnposted(claimed, kept, stampBefore, postedAt);
          }
        }
      } finally {
        await plan?.finish();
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

  if (untriedIds.length > 0 && followUps) {
    deferred = await deferToFollowUp("serp-enqueue", untriedIds, {
      ...followUpOptions,
      // A first measurement that stopped early stays one in its follow-up.
      requested,
    });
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

const unitIdOf = (input: SerpFetchInput): number =>
  Number(input.tag.split(":")[1]);

const idsOf = (inputs: readonly SerpFetchInput[]): number[] =>
  inputs.map(unitIdOf).filter((id) => Number.isFinite(id));

/** Gives a claimed unit that was not posted its old stamp back. Never throws. */
async function releaseUnposted(
  claimed: ReadonlySet<number>,
  kept: ReadonlySet<number>,
  stampBefore: ReadonlyMap<number, Date | null>,
  claimedAt: Date,
): Promise<void> {
  for (const id of claimed) {
    if (kept.has(id)) continue;
    try {
      await serpKeywordRepo.releaseClaim(
        id,
        stampBefore.get(id) ?? null,
        claimedAt,
      );
    } catch (error) {
      // The reconcile sweep frees a stamp nothing came of on the next day.
      log.error({ err: error, unitId: id }, "claim not released");
    }
  }
}

async function stampUnits(unitIds: number[], at: Date): Promise<void> {
  if (unitIds.length === 0) return;
  try {
    await serpKeywordRepo.updateLastEnqueuedAtByIds(unitIds, at);
  } catch (error) {
    log.error({ err: error, unitIds }, "posted units not stamped");
  }
}

/** The depth each payer of a unit is charged for: its own, not the posted one. */
function payerDepth(
  plan: RankCheckBatchPlan,
  unitId: number,
  postedDepth: number,
): (projectId: number) => number {
  const payers = plan.payingProjects?.get(unitId) ?? [];
  return (projectId) =>
    payers.find((payer) => payer.projectId === projectId)?.depth ?? postedDepth;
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
      depthForProject: payerDepth(plan, row.serpKeywordId, row.depth),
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
 * units with the time of the post (so no run posts them a second time) and
 * puts the expected cost into the books, settling the batch's reservations with
 * it. The projects that pay for the units are charged, so the days withheld for
 * them before the post are shown again. Never throws.
 */
async function recordUnconfirmedBatch(
  plan: RankCheckBatchPlan,
  postedAt: Date,
): Promise<void> {
  plan.markPosted();
  const unitIds = idsOf(plan.postable);
  await stampUnits(unitIds, postedAt);
  const ledger = await recordUnconfirmedSerpTasks(
    plan.postable.map((input) => ({
      serpKeywordId: unitIdOf(input),
      hasOperator: hasSerpOperator(input.keyword),
      depth: input.depth,
      depthForProject: payerDepth(plan, unitIdOf(input), input.depth),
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
