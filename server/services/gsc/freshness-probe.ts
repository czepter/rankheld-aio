import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";

export type { GscPropertyWithConnection } from "#server/repositories/gsc-property.repo";
export type { RawDailyMetricRow } from "#server/repositories/gsc-daily.repo";

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the two DB reads
 * `processGscFreshnessProbe`'s default dependencies used to run inline —
 * moved verbatim (same query shape) into the repository layer, exposed here
 * so server/workers/processors/gsc-freshness-probe.ts stops importing
 * `#server/db`/`#server/db/schema.postgres` directly.
 */

/** A GSC property joined with its OAuth connection, or `null` if not found. */
export async function loadGscPropertyWithConnection(
  projectGscPropertyId: number,
) {
  return gscPropertyRepo.findByIdWithConnection(projectGscPropertyId);
}

/** Raw (unmapped) `gsc_daily` rows for one property within an inclusive date range. */
export async function loadLocalDailyRows(
  projectGscPropertyId: number,
  startDate: string,
  endDate: string,
) {
  return gscDailyRepo.rawDailyMetricRowsByPropertyAndDateRange(
    projectGscPropertyId,
    startDate,
    endDate,
  );
}
