import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type {
  VolumeDatasetStatus,
  VolumeFetchInput,
  VolumeTaskPost,
} from "../lib/serp/provider";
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
import {
  recordEmptySearchVolumes as defaultRecordEmptySearchVolumes,
  selectPendingVolumeUnits as defaultSelectPending,
} from "#server/services/serp/volume-pending";
import {
  planVolumeBatch,
  volumeGroupKey,
} from "#server/services/serp/volume-spend";
import { adsAcceptsKeyword } from "~~/shared/utils/ads-keyword";

const log = componentLogger("serpVolumeEnqueue");

// Keywords Data supports up to 1000 keywords per task. Units are grouped by
// `(locationCode, languageCode)` first and then chunked into batches of up to
// 1000 so each market produces the minimum number of `$0.06` tasks.
export const VOLUME_BATCH_SIZE = 1000;
export const VOLUME_INFLIGHT_TTL_SECONDS = 21600; // 6 hours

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
  /**
   * Free Google Ads status check (`GET /v3/keywords_data/google_ads/status`):
   * reports when Google Ads last refreshed its monthly search-volume dataset.
   */
  fetchVolumeStatus?: () => Promise<VolumeDatasetStatus>;
};

/**
 * Freshness cutoff used for explicit on-add first-fetch jobs: any existing
 * `keyword_search_volume` row (fetched at or after Unix epoch) satisfies it, so
 * on-add fetches only brand-new keywords that have never been measured yet and
 * never re-bills already-measured keywords before Google Ads publishes new data.
 */
export const FIRST_FETCH_ONLY_SINCE = new Date(0);

/**
 * Turn DataForSEO's `google_ads/status` (`actual_data` + `date_update`) into a
 * UTC freshness cutoff for `selectPendingVolumeUnits`.
 *
 * Returns `undefined` when `actualData` is false or `dateUpdate` is missing or
 * invalid — callers must skip scheduled refreshes instead of falling back to
 * the calendar-month start.
 *
 * Clamped to the start of today (UTC) so a future date from upstream clock
 * skew can never produce `freshSince > now`, which would otherwise re-select
 * freshly fetched rows on every run.
 */
export function volumeFreshSince(
  status: VolumeDatasetStatus,
  now: Date = new Date(),
): Date | undefined {
  if (!status.actualData) {
    return undefined;
  }
  if (!status.dateUpdate || !/^\d{4}-\d{2}-\d{2}$/.test(status.dateUpdate)) {
    return undefined;
  }
  const parsed = new Date(`${status.dateUpdate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== status.dateUpdate
  ) {
    return undefined;
  }
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return parsed.getTime() > todayUtc.getTime() ? todayUtc : parsed;
}

export type VolumeInFlightUnit = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

export type VolumeInFlightClaims = {
  /**
   * Atomically claims units not already in flight (`SET key 1 EX 21600 NX`),
   * returning only the subset claimed by this caller. Falls back to returning
   * all units if Redis is unavailable.
   */
  claim: <T extends VolumeInFlightUnit>(units: readonly T[]) => Promise<T[]>;
  /** Releases previously claimed units on definite non-billed failure/refusal. */
  release: (units: readonly VolumeInFlightUnit[]) => Promise<void>;
};

export function volumeInFlightKey(unit: VolumeInFlightUnit): string {
  return `serp:volume:inflight:${unit.locationCode}:${unit.languageCode}:${unit.normalizedKeyword}`;
}

export const redisVolumeInFlightClaims: VolumeInFlightClaims = {
  async claim<T extends VolumeInFlightUnit>(units: readonly T[]): Promise<T[]> {
    if (units.length === 0) return [];
    try {
      const redis = getRedis();
      const pipeline = redis.pipeline();
      for (const unit of units) {
        pipeline.set(
          volumeInFlightKey(unit),
          "1",
          "EX",
          VOLUME_INFLIGHT_TTL_SECONDS,
          "NX",
        );
      }
      const results = await pipeline.exec();
      if (!results) return [...units];
      const claimed: T[] = [];
      for (let i = 0; i < units.length; i++) {
        const [err, reply] = results[i] ?? [null, null];
        if (err || reply === "OK") {
          claimed.push(units[i]!);
        }
      }
      return claimed;
    } catch (error) {
      log.warn(
        { err: error, count: units.length },
        "search-volume in-flight Redis claim failed; proceeding without dedupe",
      );
      return [...units];
    }
  },
  async release(units: readonly VolumeInFlightUnit[]): Promise<void> {
    if (units.length === 0) return;
    try {
      await getRedis().del(...units.map(volumeInFlightKey));
    } catch (error) {
      log.warn(
        { err: error, count: units.length },
        "search-volume in-flight Redis release failed",
      );
    }
  },
};

/**
 * Groups units by `(locationCode, languageCode)` first and then slices each
 * market group into chunks of at most `batchSize` (1000) so mixed markets are
 * never split across multiple `$0.06` tasks unnecessarily.
 */
export function groupAndChunkVolumeUnits<
  T extends { locationCode: number; languageCode: string },
>(units: readonly T[], batchSize: number = VOLUME_BATCH_SIZE): T[][] {
  const byMarket = new Map<string, T[]>();
  for (const unit of units) {
    const key = volumeGroupKey(unit);
    const list = byMarket.get(key);
    if (list) {
      list.push(unit);
    } else {
      byMarket.set(key, [unit]);
    }
  }
  const batches: T[][] = [];
  for (const group of byMarket.values()) {
    for (let i = 0; i < group.length; i += batchSize) {
      batches.push(group.slice(i, i + batchSize));
    }
  }
  return batches;
}

export type SerpVolumeEnqueueDeps = {
  selectPendingVolumeUnits?: typeof defaultSelectPending;
  recordEmptySearchVolumes?: typeof defaultRecordEmptySearchVolumes;
  provider?: VolumeProvider;
  /** The spend guard; tests pass one that admits everything. */
  planBatch?: typeof planVolumeBatch;
  /** Schedules the follow-up job; tests pass a recorder. */
  scheduler?: FollowUpScheduler;
  /** In-flight dedupe claim/release; defaults to Redis SET NX EX. */
  inFlightClaims?: VolumeInFlightClaims;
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
  const recordEmpty =
    deps.recordEmptySearchVolumes ?? defaultRecordEmptySearchVolumes;
  const provider = deps.provider ?? new DataForSeoSerpProvider();
  const planBatch = deps.planBatch ?? planVolumeBatch;
  const inFlightClaims = deps.inFlightClaims ?? redisVolumeInFlightClaims;

  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;
  const isOnAdd = explicitIds && !job.data?.followUp;

  let freshSince: Date | undefined;
  if (isOnAdd) {
    // Explicit on-add jobs only fetch units that have no volume row yet; they
    // never fall back to calendar-month start (which would re-bill already
    // measured keywords in the first days of a month before Google Ads updates).
    freshSince = FIRST_FETCH_ONLY_SINCE;
  } else if (provider.fetchVolumeStatus) {
    let status: VolumeDatasetStatus;
    try {
      status = await provider.fetchVolumeStatus();
    } catch (error) {
      throw toJobError(error);
    }
    freshSince = volumeFreshSince(status);
    if (!freshSince) {
      log.warn(
        { status },
        status.actualData
          ? "google_ads/status returned no valid date_update; skipping scheduled search-volume refresh"
          : "google_ads/status reports actual_data=false; skipping scheduled search-volume refresh",
      );
      return { enqueued: 0, unconfirmed: 0, deferred: 0 };
    }
  }

  const units = await selectPending(explicitIds ? ids : undefined, freshSince);

  if (units.length === 0) return { enqueued: 0, unconfirmed: 0, deferred: 0 };

  const validUnits: typeof units = [];
  const invalidUnits: typeof units = [];
  for (const unit of units) {
    if (adsAcceptsKeyword(unit.normalizedKeyword)) {
      validUnits.push(unit);
    } else {
      invalidUnits.push(unit);
    }
  }

  if (invalidUnits.length > 0) {
    await recordEmpty(invalidUnits);
    log.info(
      { invalidCount: invalidUnits.length },
      "recorded monthly null search-volume sentinels for keywords unsupported by Google Ads",
    );
  }

  if (validUnits.length === 0) {
    return { enqueued: 0, unconfirmed: 0, deferred: 0 };
  }

  const batches = groupAndChunkVolumeUnits(validUnits, VOLUME_BATCH_SIZE);

  let enqueued = 0;
  let unconfirmed = 0;
  let untriedIds: number[] = [];
  let accepted = 0;
  const refusedCodes: number[] = [];
  const skips = createSkipCollector("search_volume");
  try {
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batchUnits = batches[batchIndex]!;
      const claimedUnits = await inFlightClaims.claim(batchUnits);
      if (claimedUnits.length === 0) continue;

      const batchInputs: VolumeFetchInput[] = claimedUnits.map((u) => ({
        keyword: u.normalizedKeyword,
        locationCode: u.locationCode,
        languageCode: u.languageCode,
      }));

      let plan: Awaited<ReturnType<typeof planVolumeBatch>>;
      try {
        plan = await planBatch(batchInputs, skips);
      } catch (error) {
        await inFlightClaims.release(claimedUnits);
        throw error;
      }

      try {
        if (plan.postable.length === 0) {
          await inFlightClaims.release(claimedUnits);
          continue;
        }

        const postableKeySet = new Set(
          plan.postable.map((input) =>
            volumeInFlightKey({
              normalizedKeyword: input.keyword,
              locationCode: input.locationCode,
              languageCode: input.languageCode,
            }),
          ),
        );
        const postableUnits: typeof claimedUnits = [];
        const skippedByPlan: typeof claimedUnits = [];
        for (const unit of claimedUnits) {
          if (postableKeySet.has(volumeInFlightKey(unit))) {
            postableUnits.push(unit);
          } else {
            skippedByPlan.push(unit);
          }
        }
        if (skippedByPlan.length > 0) {
          await inFlightClaims.release(skippedByPlan);
        }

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
            await inFlightClaims.release(postableUnits);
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
          untriedIds = batches
            .slice(batchIndex + 1)
            .flatMap((batch) =>
              batch.flatMap((unit) => unit.serpKeywordIds ?? []),
            );
          break;
        }
        if (tasks.length > 0) {
          plan.markPosted();
          if (refused.length > 0) {
            const refusedKeywords = new Set(
              refused.flatMap((group) => group.keywords),
            );
            const refusedUnits = postableUnits.filter((unit) =>
              refusedKeywords.has(unit.normalizedKeyword),
            );
            if (refusedUnits.length > 0) {
              await inFlightClaims.release(refusedUnits);
            }
          }
        } else {
          await inFlightClaims.release(postableUnits);
        }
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
