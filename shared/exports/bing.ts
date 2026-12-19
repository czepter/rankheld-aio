/** The exportable tables of the Bing lists. */

import type { ExportColumn, ExportTable } from "../utils/table-export";

export type BingMetricsExportRow = {
  clicks: number;
  impressions: number;
  /** Percent. */
  ctr: number;
  position: number | null;
  clickPosition: number | null;
  change: number | null;
};

export type BingQueryExportRow = BingMetricsExportRow & {
  query: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

export type BingPageExportRow = BingMetricsExportRow & {
  url: string;
};

export type BingCrawlIssueExportRow = {
  url: string;
  httpCode: number | null;
  /** The decoded issues, already worded. */
  issues: string;
  inLinks: number | null;
};

export type BingLinkCountExportRow = {
  url: string;
  linkCount: number;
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

const metrics = <Row extends BingMetricsExportRow>(): ExportColumn<Row>[] => [
  column("clicks", "integer", (row) => row.clicks),
  column("impressions", "integer", (row) => row.impressions),
  column("ctr", "percent", (row) => row.ctr),
  column("position", "decimal", (row) => row.position),
  column("clickPosition", "decimal", (row) => row.clickPosition),
  column("change", "decimal", (row) => row.change),
];

export const bingQueriesTable: ExportTable<BingQueryExportRow> = {
  key: "bing-queries",
  columns: [
    column("query", "text", (row) => row.query),
    ...metrics<BingQueryExportRow>(),
    column("firstSeen", "date", (row) => row.firstSeenDate),
    column("lastSeen", "date", (row) => row.lastSeenDate),
  ],
};

export const bingPagesTable: ExportTable<BingPageExportRow> = {
  key: "bing-pages",
  columns: [
    column("url", "url", (row) => row.url),
    ...metrics<BingPageExportRow>(),
  ],
};

export const bingCrawlIssuesTable: ExportTable<BingCrawlIssueExportRow> = {
  key: "bing-crawl-issues",
  columns: [
    column("url", "url", (row) => row.url),
    column("httpCode", "integer", (row) => row.httpCode),
    column("issues", "text", (row) => row.issues),
    column("inboundLinks", "integer", (row) => row.inLinks),
  ],
};

export const bingLinkCountsTable: ExportTable<BingLinkCountExportRow> = {
  key: "bing-link-counts",
  columns: [
    column("url", "url", (row) => row.url),
    column("inboundLinks", "integer", (row) => row.linkCount),
  ],
};
