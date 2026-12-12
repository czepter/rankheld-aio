/** The exportable table of the domain research pages tab (RANKH-52). */

import type { DomainPageRow } from "../types/domain-research";
import type { ExportColumn, ExportTable } from "../utils/table-export";

export type DomainPageExportRow = DomainPageRow & { market: string };

const column = (
  key: string,
  type: ExportColumn<DomainPageExportRow>["type"],
  value: ExportColumn<DomainPageExportRow>["value"],
): ExportColumn<DomainPageExportRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

export const domainPagesTable: ExportTable<DomainPageExportRow> = {
  key: "domain-pages",
  columns: [
    column("url", "url", (row) => row.url),
    column("trafficEstimated", "decimal", (row) => row.estimatedTraffic),
    column("keywordCount", "integer", (row) => row.keywordCount),
    column("market", "text", (row) => row.market),
  ],
};
