/** The exportable tables of the Search Console lists. */

import type { ExportColumn, ExportTable } from "../utils/table-export";

export type GscMetricsRow = {
  clicks: number;
  impressions: number;
  /** Percent. */
  ctr: number;
  position: number | null;
  /** Position change over 7 days; null when there is nothing to compare. */
  change: number | null;
};

export type GscQueryExportRow = GscMetricsRow & {
  query: string;
  targetPageUrl: string | null;
  /** As the table words it. */
  targetStatus: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

export type GscPageExportRow = GscMetricsRow & {
  title: string;
  url: string;
};

export type GscQueryGroupExportRow = GscMetricsRow & {
  name: string;
  keywords: number;
};

const column = <Row>(
  key: string,
  type: ExportColumn<Row>["type"],
  value: ExportColumn<Row>["value"],
): ExportColumn<Row> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

const metrics = <Row extends GscMetricsRow>(): ExportColumn<Row>[] => [
  column("clicks", "integer", (row) => row.clicks),
  column("impressions", "integer", (row) => row.impressions),
  column("ctr", "percent", (row) => row.ctr),
  column("position", "decimal", (row) => row.position),
  column("change7d", "decimal", (row) => row.change),
];

export const gscQueriesTable: ExportTable<GscQueryExportRow> = {
  key: "gsc-queries",
  columns: [
    column("query", "text", (row) => row.query),
    ...metrics<GscQueryExportRow>(),
    column("targetPage", "url", (row) => row.targetPageUrl),
    column("targetStatus", "text", (row) => row.targetStatus),
    column("firstSeen", "date", (row) => row.firstSeenDate),
    column("lastSeen", "date", (row) => row.lastSeenDate),
  ],
};

export const gscPagesTable: ExportTable<GscPageExportRow> = {
  key: "gsc-pages",
  columns: [
    column("page", "text", (row) => row.title),
    column("url", "url", (row) => row.url),
    ...metrics<GscPageExportRow>(),
  ],
};

export const gscQueryGroupsTable: ExportTable<GscQueryGroupExportRow> = {
  key: "gsc-query-groups",
  columns: [
    column("group", "text", (row) => row.name),
    column("keywords", "integer", (row) => row.keywords),
    ...metrics<GscQueryGroupExportRow>(),
  ],
};
