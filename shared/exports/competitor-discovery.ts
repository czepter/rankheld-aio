/**
 * The exportable table of competitor discovery (RANKH-53), and the filter the
 * page and the export both run (`filterRows`): at most 100 domains, so the whole
 * set is on the client and neither needs a round trip.
 *
 * "Visibility" here is the data provider's estimate for the entered keywords.
 * It is never the measured visibility of the competitor board; the column
 * heading says so.
 */

import type {
  DiscoveredDomain,
  DiscoveredDomainStatus,
} from "../types/competitor-research";
import type { ExportColumn, ExportTable } from "../utils/table-export";

export type DiscoveryExportRow = DiscoveredDomain & { statusLabel: string };

const column = (
  key: string,
  type: ExportColumn<DiscoveryExportRow>["type"],
  value: ExportColumn<DiscoveryExportRow>["value"],
): ExportColumn<DiscoveryExportRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

export const competitorDiscoveryTable: ExportTable<DiscoveryExportRow> = {
  key: "competitor-discovery",
  columns: [
    column("domain", "text", (row) => row.domain),
    column("sharedKeywords", "integer", (row) => row.sharedKeywords),
    column("visibilityEstimated", "decimal", (row) => row.providerVisibility),
    column("trafficEstimated", "decimal", (row) => row.estimatedTraffic),
    column("avgPosition", "integer", (row) => row.avgPosition),
    column("status", "text", (row) => row.statusLabel),
  ],
};

export type DiscoveryFilter = {
  /** The domain contains this text. */
  q?: string;
  /** Only these statuses; empty or missing = all. */
  statuses?: DiscoveredDomainStatus[];
  /** At least this many shared keywords; a row without the figure is left out. */
  minShared?: number;
};

export function filterRows<Row extends DiscoveredDomain>(
  rows: readonly Row[],
  filter: DiscoveryFilter,
): Row[] {
  const q = (filter.q ?? "").trim().toLowerCase();
  const statuses =
    filter.statuses && filter.statuses.length > 0 ? filter.statuses : null;
  return rows.filter((row) => {
    if (q !== "" && !row.domain.toLowerCase().includes(q)) return false;
    if (statuses && !statuses.includes(row.status)) return false;
    if (filter.minShared !== undefined) {
      if (
        row.sharedKeywords === null ||
        row.sharedKeywords < filter.minShared
      ) {
        return false;
      }
    }
    return true;
  });
}
