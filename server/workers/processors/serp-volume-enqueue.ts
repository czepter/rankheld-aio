import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type { VolumeFetchInput, VolumeTaskPost } from "../lib/serp/provider";
import { ProviderError } from "#server/services/provider/errors";
import {
  recordPostedVolumeTasks,
  recordUnconfirmedVolumeBatch,
} from "#server/services/provider/task-ledger";
import { toJobError } from "../lib/job-failures";
import { createSkipCollector } from "#server/services/serp/enqueue-spend";
import { selectPendingVolumeUnits as defaultSelectPending } from "#server/services/serp/volume-pending";
import { planVolumeBatch } from "#server/services/serp/volume-spend";

// Keywords Data supports up to 1000 keywords per task. A flat 1000-input batch
// guarantees no single loc+lang task exceeds the cap, since buildVolumeTaskPostBody
// only ever splits a batch into smaller loc+lang groups.
const BATCH_SIZE = 1000;

export type SerpVolumeEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
  };
};

type VolumeProvider = {
  enqueueVolume: (inputs: VolumeFetchInput[]) => Promise<VolumeTaskPost[]>;
};

export type SerpVolumeEnqueueDeps = {
  selectPendingVolumeUnits?: typeof defaultSelectPending;
  provider?: VolumeProvider;
  /** The spend guard; tests pass one that admits everything. */
  planBatch?: typeof planVolumeBatch;
};

/**
 * Dispatch DataForSEO Keywords-Data (search volume) tasks for active keyword
 * triples that lack current-month volume. Fed by the daily cron (all active) or
 * the on-add hook (explicit serpKeywordIds). The month-guard lives in
 * selectPendingVolumeUnits, so both paths are idempotent within a calendar month.
 *
 * Scheduled spend (RANKH-43): each batch is held against the limits before it
 * is posted (`planVolumeBatch`); groups the limits refuse are skipped and
 * recorded, and picked up by the next run that fits.
 */
export async function processSerpVolumeEnqueue(
  job: SerpVolumeEnqueueJob,
  deps: SerpVolumeEnqueueDeps = {},
): Promise<{ enqueued: number }> {
  const selectPending = deps.selectPendingVolumeUnits ?? defaultSelectPending;
  const provider = deps.provider ?? new DataForSeoSerpProvider();
  const planBatch = deps.planBatch ?? planVolumeBatch;

  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;
  const units = await selectPending(explicitIds ? ids : undefined);

  if (units.length === 0) return { enqueued: 0 };

  const inputs: VolumeFetchInput[] = units.map((u) => ({
    keyword: u.normalizedKeyword,
    locationCode: u.locationCode,
    languageCode: u.languageCode,
  }));

  let enqueued = 0;
  const skips = createSkipCollector("search_volume");
  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const plan = await planBatch(inputs.slice(i, i + BATCH_SIZE), skips);
    try {
      if (plan.postable.length === 0) continue;
      let tasks: VolumeTaskPost[];
      try {
        tasks = await provider.enqueueVolume(plan.postable);
      } catch (error) {
        // No answer, but the tasks may be posted and billed: count the money
        // and do not let a job retry post them again. The reconcile sweep
        // imports them when they turn up.
        if (error instanceof ProviderError && error.possiblyBilled) {
          plan.markPosted();
          await recordUnconfirmedVolumeBatch(plan.postable, plan.settle);
        }
        throw toJobError(error);
      }
      if (tasks.length > 0) plan.markPosted();
      // Posted and billed: one ledger entry per task, charged to the projects
      // that pay for it. When something could not be written the reservations
      // stay open (they expire on their own) instead of being given back.
      await recordPostedVolumeTasks(tasks, plan.settle, plan.payersByGroup);
      enqueued += plan.postable.length;
    } finally {
      await plan.finish();
    }
  }
  await skips.flush(new Date());

  return { enqueued };
}
