/** The exportable tables of the Bing lists. */

import type { ExportColumn, ExportTable } from "../utils/table-export";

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
