import * as gaDailyRepo from "#server/repositories/ga-daily.repo";
import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import { enqueueGaBackfill } from "#server/utils/ga-sync";
import {
  createGaSyncCompleteEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";

import type { GaSyncNotes } from "~~/shared/utils/analytics-metrics";
import {
  getGaTransport,
  withGaRateLimit,
  type GaRateLimiter,
  type GaTransport,
} from "./ga-transport";
import { createGoogleProvider } from "./providers/google";
import {
  runGaBackfill,
  runGaIncremental,
  type GaSyncProperty,
  type GaSyncResult,
} from "./sync";

export type GaJobKind = "backfill" | "incremental";

export type GaJobOutcome =
  | { status: "completed"; result: GaSyncResult }
  | {
      status: "skipped";
      reason:
        | "property_missing"
        | "disconnected"
        | "reauth_required"
        | "backfill_pending";
    };

export type GaJobDeps = {
  /** Replaces the transport, for tests. */
  transport?: GaTransport;
  limiter?: GaRateLimiter;
  now?: Date;
};

/**
 * One analytics sync job for a property: loads it, checks that it can run,
 * syncs, records the outcome and the sync event. Errors are recorded on the
 * property and thrown on; the worker decides whether to retry and who to mail.
 */
export async function runGaSyncJob(
  kind: GaJobKind,
  args: { projectGaPropertyId: number; projectId: number },
  deps: GaJobDeps = {},
): Promise<GaJobOutcome> {
  const property = await gaPropertyRepo.findByIdWithConnection(
    args.projectGaPropertyId,
  );
  if (!property || property.projectId !== args.projectId) {
    return { status: "skipped", reason: "property_missing" };
  }
  if (property.disconnectedAt || !property.gaConnection) {
    return { status: "skipped", reason: "disconnected" };
  }
  if (property.gaConnection.reauthRequiredAt) {
    return { status: "skipped", reason: "reauth_required" };
  }
  // The nightly run waits for the backfill: it would only fill the last days.
  if (kind === "incremental" && property.backfillStatus !== "completed") {
    return { status: "skipped", reason: "backfill_pending" };
  }

  const syncProperty: GaSyncProperty = {
    id: property.id,
    projectId: property.projectId,
    propertyId: property.propertyId,
    backfillMonths: property.backfillMonths,
    timeZone: property.timeZone,
  };
  // A resumed or reconnected backfill fetches only the months not stored yet.
  const stored =
    kind === "backfill" ? await gaDailyRepo.dateBounds(property.id) : null;

  if (kind === "backfill") {
    await gaPropertyRepo.setBackfillStatus(property.id, "running", "running");
  }

  try {
    const provider = createGoogleProvider(
      deps.transport ??
        withGaRateLimit(
          await getGaTransport(property.gaConnection),
          deps.limiter,
        ),
    );
    const result =
      kind === "backfill"
        ? await runGaBackfill({
            property: syncProperty,
            provider,
            now: deps.now,
            stored: stored ? { first: stored.first, last: stored.last } : null,
          })
        : await runGaIncremental({
            property: syncProperty,
            provider,
            now: deps.now,
          });

    await gaPropertyRepo.markSyncCompleted(property.id, {
      lastSyncAt: new Date(),
      lastSyncStatus: "completed",
      // A short run must not hide what the longer one found: sampled and
      // thresholded history stays flagged until a full backfill replaces it.
      lastSyncNotes:
        kind === "backfill" && !stored
          ? result.notes
          : mergeSyncNotes(property.lastSyncNotes, result.notes),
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
    if (kind === "backfill") {
      await gaPropertyRepo.setBackfillStatus(property.id, "failed", "failed");
    } else {
      await gaPropertyRepo.markSyncStatus(property.id, "failed");
    }
    throw error;
  }
}

function mergeSyncNotes(
  previous: GaSyncNotes | null,
  next: GaSyncNotes,
): GaSyncNotes {
  return {
    sampled: Boolean(previous?.sampled) || next.sampled,
    thresholded: Boolean(previous?.thresholded) || next.thresholded,
    otherRow: Boolean(previous?.otherRow) || next.otherRow,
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
export async function requeueGaBackfill(property: {
  id: number;
  projectId: number;
}): Promise<void> {
  await gaPropertyRepo.setBackfillStatus(property.id, "queued", "queued");
  await enqueueGaBackfill({
    projectGaPropertyId: property.id,
    projectId: property.projectId,
  });
}
