import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import { measurementsPerMonth } from "~~/shared/utils/serp-cost-estimate";

/** A bulk action that raises what the selected keywords cost per month. */
export type BulkChange = {
  ids: string[];
  fetchFrequency?: SerpFetchFrequency;
  active?: true;
};

type Row = { active: boolean; fetchFrequency: SerpFetchFrequency };

/**
 * Measurements per month the change adds: what an owner who may not see amounts
 * is told instead of the price.
 */
export function addedMeasurements(
  rows: readonly Row[],
  change: BulkChange,
): number {
  const monthly = (row: Row) =>
    row.active ? measurementsPerMonth(row.fetchFrequency) : 0;
  const rise = rows.reduce(
    (sum, row) =>
      sum +
      monthly({
        active: change.active ?? row.active,
        fetchFrequency: change.fetchFrequency ?? row.fetchFrequency,
      }) -
      monthly(row),
    0,
  );
  return Math.max(0, Math.round(rise));
}
