import { createId } from "@paralleldrive/cuid2";

import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import { DEFAULT_SERP_DEPTH } from "#server/services/serp/constants";
import { recordPostedSerpTasks } from "#server/services/provider/task-ledger";
import { hasSerpOperator } from "~~/shared/utils/serp-cost-estimate";
import { createSkipCollector, planRankCheckBatch } from "./enqueue-spend";
import { isSerpKeywordDue } from "~~/shared/utils/serp-fetch-frequency";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";

import type { SerpFetchInput } from "#server/workers/lib/serp/provider";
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
};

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

  if (rows.length === 0)
    return {
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
    };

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

  if (enqueueableRows.length === 0)
    return {
      enqueued: 0,
      skippedInFlight,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
    };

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
  // Units the provider accepted but returned no task id for. They are neither
  // enqueued nor skipped, and before this they were counted as enqueued and
  // stamped as enqueued anyway — see the return value's doc comment.
  const droppedIds: number[] = [];
  const acceptedIds: number[] = [];

  const skips = createSkipCollector();

  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE);
    // Hold the batch against the limits before anything is posted. A unit that
    // nobody can pay for stays out and is not stamped below.
    const plan = await planRankCheckBatch(batch, skips);
    try {
      if (plan.postable.length === 0) continue;
      const results = await provider.enqueue(plan.postable);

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
        } => row.providerTaskId !== null && Number.isFinite(row.serpKeywordId),
      );
      if (logRows.length > 0) {
        // A retried BullMQ job could re-enqueue the same provider task; the
        // unique index on provider_task_id would otherwise throw and abort
        // the whole job.
        await serpTaskLogRepo.insertLogRowsIgnoringDuplicates(
          logRows.map((row) => ({
            serpKeywordId: row.serpKeywordId,
            providerTaskId: row.providerTaskId,
            costUsd: row.costUsd,
          })),
        );
        // The tasks are posted and billed: one ledger entry with the
        // provider's cost, and a charge for every project that pays for the
        // unit (the ones within their limit). The batch's reservations settle
        // in the same transaction.
        await recordPostedSerpTasks(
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
        await plan.accepted(
          logRows.map((row) => row.serpKeywordId),
          new Date(),
        );
      }

      for (const outcome of outcomes) {
        if (
          outcome.providerTaskId !== null &&
          Number.isFinite(outcome.serpKeywordId)
        ) {
          acceptedIds.push(outcome.serpKeywordId);
        } else if (Number.isFinite(outcome.serpKeywordId)) {
          droppedIds.push(outcome.serpKeywordId);
        }
      }

      enqueued += logRows.length;
    } finally {
      await plan.finish();
    }
  }

  await skips.flush(new Date());

  if (droppedIds.length > 0) {
    log.warn(
      { dropped: droppedIds.length, unitIds: droppedIds },
      "units got no provider task id and were left un-stamped for re-enqueue",
    );
  }

  // Stamp only the units that actually reached the provider. Stamping the
  // dropped ones — which is what `enqueueableRows` did — is what made this
  // silent: `lastEnqueuedAt` is the cadence gate, so a unit with no task id
  // was both invisible to reconcile (no serp_task_log row to find) and
  // ineligible for re-enqueue until its next window. The keyword simply
  // stopped being measured, and every counter still added up.
  if (acceptedIds.length > 0) {
    await serpKeywordRepo.updateLastEnqueuedAtByIds(acceptedIds, new Date());
  }

  return {
    enqueued,
    skippedInFlight,
    droppedNoTaskId: droppedIds.length,
    skippedSpendLimit: skips.unitsSkipped,
  };
}
