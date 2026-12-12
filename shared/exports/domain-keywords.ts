/**
 * The exportable table of the domain research keywords tab (RANKH-52). The
 * rows are the pages the client has loaded for the current filter and sort;
 * `market` is the same for every row and names where the numbers come from.
 */

import type { DomainKeywordRow } from "../types/domain-research";
import type { ExportColumn, ExportTable } from "../utils/table-export";

export type DomainKeywordExportRow = DomainKeywordRow & { market: string };

const column = (
  key: string,
  type: ExportColumn<DomainKeywordExportRow>["type"],
  value: ExportColumn<DomainKeywordExportRow>["value"],
): ExportColumn<DomainKeywordExportRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

export const domainKeywordsTable: ExportTable<DomainKeywordExportRow> = {
  key: "domain-keywords",
  columns: [
    column("keyword", "text", (row) => row.keyword),
    column("rank", "integer", (row) => row.rank),
    column("volume", "integer", (row) => row.volume),
    column("trafficEstimated", "decimal", (row) => row.estimatedTraffic),
    column("cpc", "decimal", (row) => row.cpc),
    column("rankingUrl", "url", (row) => row.rankingUrl),
    column("difficulty", "integer", (row) => row.difficulty),
    column("market", "text", (row) => row.market),
  ],
};
