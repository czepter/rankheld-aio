import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { enqueueGaBackfill } from "#server/utils/ga-sync";
import { componentLogger } from "#server/infra/logger";
import {
  createGaSyncCompleteEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";

import type { AnalyticsSyncNotes } from "~~/shared/utils/analytics-metrics";
import {
  getGaTransport,
  withGaRateLimit,
  type GaRateLimiter,
  type GaTransport,
} from "./ga-transport";
import { providerOfTokenConnection } from "./access";
import { analyticsSource } from "./providers/registry";
import { gateOfSource } from "./gate";
import { createGoogleProvider } from "./providers/google";
import type { AnalyticsProvider } from "./providers/types";
import {
  backfillWindows,
  runBackfill,
  runIncremental,
  type SyncedSource,
  type AnalyticsSyncResult,
} from "./sync";

const log = componentLogger("gaSync");

export type GaJobKind = "backfill" | "incremental";

export type GaJobOutcome =
  | { status: "completed"; result: AnalyticsSyncResult }
  | {
      status: "skipped";
      reason:
        | "property_missing"
        | "disconnected"
        | "reauth_required"
        | "backfill_pending"
        | "time_zone_changed";
    };

export type AnalyticsJobDeps = {
  /** Replaces the transport, for tests. */
  transport?: GaTransport;
  limiter?: GaRateLimiter;
  now?: Date;
};

/** The product name of a source row, for messages about a failed job. */
export async function analyticsSourceName(
  analyticsSourceId: number,
): Promise<string> {
  const source =
    await analyticsSourceRepo.findByIdWithConnection(analyticsSourceId);
  return analyticsSource(source?.provider ?? "google").name;
}

/**
 * One analytics sync job for a property: loads it, checks that it can run,
 * syncs, records the outcome and the sync event. Errors are recorded on the
 * property and thrown on; the worker decides whether to retry and who to mail.
 */
export async function runAnalyticsSyncJob(
  kind: GaJobKind,
  args: { analyticsSourceId: number; projectId: number },
  deps: AnalyticsJobDeps = {},
): Promise<GaJobOutcome> {
  const property = await analyticsSourceRepo.findByIdWithConnection(
    args.analyticsSourceId,
  );
  if (!property || property.projectId !== args.projectId) {
    return { status: "skipped", reason: "property_missing" };
  }
  const gate = gateOfSource(property);
  if (gate === "missing") {
    return { status: "skipped", reason: "disconnected" };
  }
  if (gate === "reauth") {
    return { status: "skipped", reason: "reauth_required" };
  }
  // The nightly run waits for the backfill: it would only fill the last days.
  if (kind === "incremental" && property.backfillStatus !== "completed") {
    return { status: "skipped", reason: "backfill_pending" };
  }

  const syncProperty: SyncedSource = {
    id: property.id,
    projectId: property.projectId,
    siteId: property.siteId,
    backfillMonths: property.backfillMonths,
    timeZone: property.timeZone,
    lastSyncAt: property.lastSyncAt,
  };
  // A resumed or reconnected backfill fetches only the months not stored yet.
  const stored =
    kind === "backfill"
      ? await analyticsDailyRepo.dateBounds(property.id)
      : null;

  if (kind === "backfill") {
    await analyticsSourceRepo.setBackfillStatus(
      property.id,
      "running",
      "running",
    );
  }

  try {
    const provider = await providerOfSource(property, deps);
    const result =
      kind === "backfill"
        ? await runBackfill({
            property: syncProperty,
            provider,
            now: deps.now,
            stored: stored ? { first: stored.first, last: stored.last } : null,
          })
        : await runIncremental({
            property: syncProperty,
            provider,
            now: deps.now,
          });

    if (await refetchAfterZoneChange(property, deps.now)) {
      return { status: "skipped", reason: "time_zone_changed" };
    }

    await analyticsSourceRepo.markSyncCompleted(property.id, {
      lastSyncAt: new Date(),
      lastSyncStatus: "completed",
      // A short run must not hide what the longer one found: sampled and
      // thresholded history stays flagged until a full backfill replaces it.
      lastSyncNotes:
        kind === "backfill" && !stored
          ? result.notes
          : mergeSyncNotes(property.lastSyncNotes, result),
      ...(kind === "backfill" ? { backfillStatus: "completed" } : {}),
    });
    await publishProjectEvent(
      property.projectId,
      createGaSyncCompleteEvent(kind, {
        dailyRows: result.dailyRows,
        landingPageRows: result.landingPageRows,
        windows: result.windows,
        propertyId: property.id,
      }),
    );
    return { status: "completed", result };
  } catch (error) {
    // A failed run may have written days of the old zone as well.
    const requeued = await refetchAfterZoneChange(property, deps.now).catch(
      (cleanupError) => {
        log.error(
          { err: cleanupError, analyticsSourceId: property.id },
          "could not remove days of the old time zone",
        );
        return false;
      },
    );
    if (requeued) throw error;
    if (kind === "backfill") {
      await analyticsSourceRepo.setBackfillStatus(
        property.id,
        "failed",
        "failed",
      );
    } else {
      await analyticsSourceRepo.markSyncStatus(property.id, "failed");
    }
    throw error;
  }
}

/**
 * Whether the source got another time zone while this run was going. The run
 * cuts its days in the zone it started with, so what it wrote after the change
 * is wrong, and a later backfill would take those months as complete. Removes
 * everything the backfill reaches and queues it again.
 *
 * Only where the user chooses the zone. A change of the site makes a new row,
 * which this run cannot write into.
 */
async function refetchAfterZoneChange(
  started: analyticsSourceRepo.AnalyticsSourceWithConnection,
  now: Date = new Date(),
): Promise<boolean> {
  if (!analyticsSource(started.provider).needsTimeZone) return false;
  const current = await analyticsSourceRepo.findByIdWithConnection(started.id);
  if (!current || current.timeZone === started.timeZone) return false;

  const [oldest] = backfillWindows(
    now,
    current.backfillMonths,
    current.timeZone,
  );
  await analyticsDailyRepo.deleteRowsFrom(current.id, oldest!.from);
  if (!current.disconnectedAt) {
    await requeueGaBackfill(current, { refetch: true });
  }
  return true;
}

/** The adapter of a connected source. */
async function providerOfSource(
  source: analyticsSourceRepo.AnalyticsSourceWithConnection,
  deps: AnalyticsJobDeps,
): Promise<AnalyticsProvider> {
  if (source.tokenConnection) {
    return providerOfTokenConnection(source.tokenConnection);
  }
  return createGoogleProvider(
    deps.transport ??
      withGaRateLimit(await getGaTransport(source.gaConnection!), deps.limiter),
  );
}

function mergeSyncNotes(
  previous: AnalyticsSyncNotes | null,
  result: AnalyticsSyncResult,
): AnalyticsSyncNotes {
  const next = result.notes;
  // Numbers arriving under the organic search segment answer the question the
  // note asks, so it goes; a run without any keeps it.
  const segmentEmpty =
    next.segmentEmpty || (previous?.segmentEmpty && result.dailyRows === 0);
  return {
    sampled: Boolean(previous?.sampled) || next.sampled,
    thresholded: Boolean(previous?.thresholded) || next.thresholded,
    otherRow: Boolean(previous?.otherRow) || next.otherRow,
    ...(segmentEmpty ? { segmentEmpty: true } : {}),
  };
}

/** How long a backfill may sit in `queued` / `running` before it is stale. */
export const GA_BACKFILL_QUEUED_STALE_MS = 60 * 60 * 1000;
export const GA_BACKFILL_RUNNING_STALE_MS = 3 * 60 * 60 * 1000;

/**
 * Whether the nightly run should queue the backfill of a property again: it
 * failed, or it was queued (or started) long ago and nothing finished it.
 * Without this a failed or lost backfill would keep the nightly run waiting
 * for ever.
 */
export function shouldRequeueBackfill(
  property: { backfillStatus: string; updatedAt: Date },
  now: Date = new Date(),
): boolean {
  const age = now.getTime() - property.updatedAt.getTime();
  switch (property.backfillStatus) {
    case "failed":
      return true;
    case "queued":
      return age > GA_BACKFILL_QUEUED_STALE_MS;
    case "running":
      return age > GA_BACKFILL_RUNNING_STALE_MS;
    default:
      return false;
  }
}

/** Marks the backfill queued again and puts a job on the queue. */
export async function requeueGaBackfill(
  property: { id: number; projectId: number },
  options: { refetch?: boolean } = {},
): Promise<void> {
  await analyticsSourceRepo.setBackfillStatus(property.id, "queued", "queued");
  await enqueueGaBackfill({
    analyticsSourceId: property.id,
    projectId: property.projectId,
    ...options,
  });
}
