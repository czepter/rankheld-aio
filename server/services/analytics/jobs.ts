import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import {
  createGaSyncCompleteEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";

import {
  getGaTransport,
  withGaRateLimit,
  type GaRateLimiter,
  type GaTransport,
} from "./ga-transport";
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
  };

  if (kind === "backfill") {
    await gaPropertyRepo.setBackfillStatus(property.id, "running", "running");
  }

  try {
    const transport =
      deps.transport ??
      withGaRateLimit(
        await getGaTransport(property.gaConnection),
        deps.limiter,
      );
    const result =
      kind === "backfill"
        ? await runGaBackfill({
            property: syncProperty,
            transport,
            now: deps.now,
          })
        : await runGaIncremental({
            property: syncProperty,
            transport,
            now: deps.now,
          });

    await gaPropertyRepo.markSyncCompleted(property.id, {
      lastSyncAt: new Date(),
      lastSyncStatus: "completed",
      lastSyncNotes: result.notes,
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
