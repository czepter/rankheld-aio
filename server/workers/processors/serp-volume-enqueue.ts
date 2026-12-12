import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type { VolumeFetchInput, VolumeTaskPost } from "../lib/serp/provider";
import {
  ProviderError,
  allTasksRefusedError,
} from "#server/services/provider/errors";
import {
  recordPostedVolumeTasks,
  recordUnconfirmedVolumeBatch,
} from "#server/services/provider/task-ledger";
import { toJobError } from "../lib/job-failures";
import {
  deferToFollowUp,
  type FollowUpScheduler,
} from "#server/services/serp/follow-up";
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
    /** How many follow-ups led to this job (see services/serp/follow-up.ts). */
    followUp?: number;
  };
};

type VolumeProvider = {
  enqueueVolume: (inputs: VolumeFetchInput[]) => Promise<VolumeTaskPost[]>;
  /** Also reports the groups the provider refused; the real provider has it. */
  enqueueVolumeDetailed?: (inputs: VolumeFetchInput[]) => Promise<{
    tasks: VolumeTaskPost[];
    rejected: { keywords: string[]; statusCode: number }[];
  }>;
};

export type SerpVolumeEnqueueDeps = {
  selectPendingVolumeUnits?: typeof defaultSelectPending;
  provider?: VolumeProvider;
  /** The spend guard; tests pass one that admits everything. */
  planBatch?: typeof planVolumeBatch;
  /** Schedules the follow-up job; tests pass a recorder. */
  scheduler?: FollowUpScheduler;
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
): Promise<{ enqueued: number; unconfirmed: number; deferred: number }> {
  const selectPending = deps.selectPendingVolumeUnits ?? defaultSelectPending;
  const provider = deps.provider ?? new DataForSeoSerpProvider();
  const planBatch = deps.planBatch ?? planVolumeBatch;

  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;
  const units = await selectPending(explicitIds ? ids : undefined);

  if (units.length === 0) return { enqueued: 0, unconfirmed: 0, deferred: 0 };

  const inputs: VolumeFetchInput[] = units.map((u) => ({
    keyword: u.normalizedKeyword,
    locationCode: u.locationCode,
    languageCode: u.languageCode,
  }));

  let enqueued = 0;
  let unconfirmed = 0;
  let untriedIds: number[] = [];
  let accepted = 0;
  const refusedCodes: number[] = [];
  const skips = createSkipCollector("search_volume");
  try {
    for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
      const plan = await planBatch(inputs.slice(i, i + BATCH_SIZE), skips);
      try {
        if (plan.postable.length === 0) continue;
        let tasks: VolumeTaskPost[];
        let refused: { keywords: string[]; statusCode: number }[] = [];
        try {
          if (provider.enqueueVolumeDetailed) {
            ({ tasks, rejected: refused } =
              await provider.enqueueVolumeDetailed(plan.postable));
          } else {
            tasks = await provider.enqueueVolume(plan.postable);
          }
        } catch (error) {
          if (!(error instanceof ProviderError && error.possiblyBilled)) {
            throw toJobError(error);
          }
          // No answer, but the tasks may be posted and billed: count the money
          // and do not post them again. The run stops instead of trying the
          // next batch (in an outage every batch would time out and be
          // booked); the batches it did not try go to a delayed follow-up with
          // their ids. The unconfirmed units have no volume yet, so the next
          // scheduled run selects them again unless their result came in.
          plan.markPosted();
          await recordUnconfirmedVolumeBatch(plan.postable, plan.settle);
          unconfirmed += plan.postable.length;
          untriedIds = units
            .slice(i + BATCH_SIZE)
            .flatMap((unit) => unit.serpKeywordIds ?? []);
          break;
        }
        if (tasks.length > 0) plan.markPosted();
        // Posted and billed: one ledger entry per task, charged to the projects
        // that pay for it. When something could not be written the reservations
        // stay open (they expire on their own) instead of being given back.
        await recordPostedVolumeTasks(tasks, plan.settle, plan.payersByGroup);
        accepted += tasks.length;
        refusedCodes.push(...refused.map((group) => group.statusCode));
        enqueued += Math.max(
          0,
          plan.postable.length -
            refused.reduce((sum, group) => sum + group.keywords.length, 0),
        );
      } finally {
        await plan.finish();
      }
    }
  } finally {
    await skips.flush(new Date());
  }

  // Every group of the run refused (empty balance, no access): nothing was
  // billed or charged; fail so the queue retries it and it shows as failed.
  if (unconfirmed === 0 && accepted === 0 && refusedCodes.length > 0) {
    throw allTasksRefusedError(refusedCodes);
  }

  const deferred = await deferToFollowUp("serp-volume", untriedIds, {
    followUp: job.data?.followUp,
    scheduler: deps.scheduler,
  });
  return { enqueued, unconfirmed, deferred };
}
