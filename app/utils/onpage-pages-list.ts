/*
 * The rules of the OnPage page list: what counts as a problem, the filters and
 * the rows of the export.
 */
import { pageIndexability } from "./page-detail-model";
import { googleStatus, type GoogleStatus } from "./google-index";
import type { ExportColumn } from "~~/shared/utils/table-export";

export type PageListRow = {
  id: string;
  url: string;
  title: string | null;
  statusCode: number | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  lastStatusCheckAt: string | null;
  googleVerdict: string | null;
  googleInspectedAt: string | null;
  clicks: number;
};

export type OwnCheck = "index" | "noindex" | "unknown";

export const ownCheck = (page: PageListRow): OwnCheck =>
  pageIndexability({
    statusCode: page.statusCode,
    metaRobots: page.metaRobots,
    robotsBlocked: page.robotsBlocked,
    canonicalUrl: null,
    finalUrl: null,
    redirectChain: [],
  });

/** Never checked and unreadable are different answers. */
export type GoogleFilter = GoogleStatus | "notChecked";

export const googleState = (page: PageListRow): GoogleFilter =>
  page.googleInspectedAt ? googleStatus(page.googleVerdict) : "notChecked";

/** A bad answer, noindex, or Google not listing the page. */
export function isProblemPage(page: PageListRow) {
  const google = googleState(page);
  return (
    (page.statusCode ?? 0) >= 400 ||
    ownCheck(page) === "noindex" ||
    google === "notIndexed" ||
    google === "error"
  );
}

/** The newest check of the crawl, for "Crawl vom 11. Dezember". */
export function crawlDay(pages: readonly PageListRow[]): string | null {
  const newest = pages.reduce(
    (max, page) =>
      page.lastStatusCheckAt && page.lastStatusCheckAt > max
        ? page.lastStatusCheckAt
        : max,
    "",
  );
  if (!newest) return null;
  return new Intl.DateTimeFormat("de-DE", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Berlin",
  }).format(new Date(newest));
}

export const pageListExportColumns = (words: {
  ownCheck: (check: OwnCheck) => string;
  google: (state: GoogleFilter) => string;
}): ExportColumn<PageListRow>[] => [
  { key: "url", headerKey: "url", type: "url", value: (row) => row.url },
  { key: "title", headerKey: "title", type: "text", value: (row) => row.title },
  {
    key: "status",
    headerKey: "status",
    type: "integer",
    value: (row) => row.statusCode,
  },
  {
    key: "ownCheck",
    headerKey: "ownCheck",
    type: "text",
    value: (row) => words.ownCheck(ownCheck(row)),
  },
  {
    key: "google",
    headerKey: "google",
    type: "text",
    value: (row) => words.google(googleState(row)),
  },
  {
    key: "checkedAt",
    headerKey: "checkedAt",
    type: "datetime",
    value: (row) => row.googleInspectedAt,
  },
  {
    key: "clicks",
    headerKey: "clicks",
    type: "integer",
    value: (row) => row.clicks,
  },
];
