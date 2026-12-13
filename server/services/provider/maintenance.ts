import { componentLogger } from "#server/infra/logger";
import * as providerCacheRepo from "#server/repositories/provider-cache.repo";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { runIsolatedSteps } from "#server/services/isolated-steps";

const log = componentLogger("providerMaintenance");

/** Ledger rows older than this are deleted. The daily rollups are kept. */
export const LEDGER_RETENTION_MONTHS = 24;

/** Closed spend reservations are kept this long, for tracing a refusal, then deleted. */
export const RESERVATION_RETENTION_DAYS = 30;

export type DailyMaintenanceSummary = {
  expiredCacheRows: number;
  deletedLedgerEntries: number;
  /** Spend reservations still open after their expiry, marked `expired`. */
  expiredReservations: number;
  /** Settled, released or expired reservations past their retention, deleted. */
  prunedReservations: number;
};

/** The retention cutoff: `months` calendar months before `now`. */
export function ledgerCutoff(now: Date, months = LEDGER_RETENTION_MONTHS) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

/**
 * The daily housekeeping of the provider gateway (job `daily-maintenance`):
 * expired cache rows go, and so do ledger entries older than 24 months (their
 * charges and adjustments follow by cascade). Reservations a crashed worker left
 * open are marked expired (the sums already ignore them after 15 minutes), and
 * closed ones are deleted after `RESERVATION_RETENTION_DAYS`. The daily rollups
 * are kept: every sum reads them, so deleting old ledger rows changes no figure.
 */
export function providerMaintenanceSteps(now: Date) {
  return {
    expiredCacheRows: () => providerCacheRepo.deleteExpired(now),
    deletedLedgerEntries: () =>
      providerCostRepo.deleteEntriesOlderThan(ledgerCutoff(now)),
    expiredReservations: () => spendReservationRepo.sweepExpired(now),
    prunedReservations: () =>
      spendReservationRepo.deleteClosedBefore(
        new Date(now.getTime() - RESERVATION_RETENTION_DAYS * 24 * 3600 * 1000),
      ),
  };
}

export async function runDailyMaintenance(
  now: Date = new Date(),
): Promise<DailyMaintenanceSummary> {
  const summary = await runIsolatedSteps(providerMaintenanceSteps(now));
  log.info(summary, "daily provider maintenance done");
  return summary;
}
