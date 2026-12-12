/**
 * The exportable table of the keyword gap (RANKH-53), and the filter and sort
 * the page and the export both run (`filterRows`, `sortRows`): at most 12,000
 * rows, so the whole set is on the client and neither needs a round trip. Both
 * only read the rows they are given; nothing here can cause a paid request.
 */

import type {
  GapFilter,
  GapRange,
  GapRow,
  GapSortKey,
  GapView,
} from "../types/competitor-research";
import { inView } from "../utils/keyword-gap";
import { normalizeSerpKeyword } from "../utils/serp-keyword-normalize";
import type { ExportColumn, ExportTable } from "../utils/table-export";

export type GapExportRow = GapRow & {
  /** The state in the language of the file. */
  stateLabel: string;
  /** Whether the state is certain, in the language of the file. */
  certaintyLabel: string;
};

const column = (
  key: string,
  type: ExportColumn<GapExportRow>["type"],
  value: ExportColumn<GapExportRow>["value"],
): ExportColumn<GapExportRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

/** Prefix of a heading that is a domain name and needs no translation. */
export const DOMAIN_HEADER_PREFIX = "domain:";

/**
 * One rank column per compared domain, headed with the domain itself, between
 * the keyword's own figures and the Search Console columns. The own site comes
 * first, then the competitors in the order requested.
 */
export function keywordGapTable(
  ownDomain: string,
  competitorDomains: readonly string[],
  view: GapView | "all" = "all",
): ExportTable<GapExportRow> {
  return {
    // The view is one line of the file name: `<project>-keyword-gap-<view>-<date>`.
    key: view === "all" ? "keyword-gap" : `keyword-gap-${view}`,
    columns: [
      column("keyword", "text", (row) => row.keyword),
      column("volume", "integer", (row) => row.volume),
      column("difficulty", "integer", (row) => row.difficulty),
      column("cpc", "decimal", (row) => row.cpc),
      column("status", "text", (row) => row.stateLabel),
      column("certainty", "text", (row) => row.certaintyLabel),
      {
        key: "ownRank",
        headerKey: `${DOMAIN_HEADER_PREFIX}${ownDomain}`,
        type: "integer",
        value: (row) => row.ownRank,
      },
      column("rankingUrl", "url", (row) => row.ownUrl),
      ...competitorDomains.map((domain, i): ExportColumn<GapExportRow> => ({
        key: `competitor${i + 1}`,
        headerKey: `${DOMAIN_HEADER_PREFIX}${domain}`,
        type: "integer",
        value: (row) => row.competitors[i]?.rank,
      })),
      column("impressions", "integer", (row) => row.gsc?.impressions),
      column("clicks", "integer", (row) => row.gsc?.clicks),
      column("position", "decimal", (row) => row.gsc?.position),
      column("tracked", "integer", (row) => (row.tracked ? 1 : 0)),
      column("saved", "integer", (row) => (row.saved ? 1 : 0)),
    ],
  };
}

function terms(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((term) => normalizeSerpKeyword(term))
    .filter((term) => term !== "");
}

function inRange(value: number | null, range: GapRange | undefined): boolean {
  if (!range || (range.min === undefined && range.max === undefined)) {
    return true;
  }
  // A range filter leaves out rows without a value for that figure.
  if (value === null) return false;
  return (
    (range.min === undefined || value >= range.min) &&
    (range.max === undefined || value <= range.max)
  );
}

/**
 * The tab, the text search (`q`: every term must be in the keyword), the terms
 * to leave out, brand terms to hide, and the ranges on volume, difficulty and
 * ranks. All on the rows given, in the browser.
 */
export function filterRows(
  rows: readonly GapRow[],
  filter: GapFilter = {},
  view?: GapView,
): GapRow[] {
  const include = terms(filter.q);
  const exclude = terms(filter.exclude);
  const brandTerms = (filter.brandTerms ?? [])
    .map((term) => normalizeSerpKeyword(term))
    .filter((term) => term !== "");
  return rows.filter((row) => {
    if (view && !inView(row, view)) return false;
    if (filter.hideUncertain && !row.certain) return false;
    const text = row.normalizedKeyword;
    if (!include.every((term) => text.includes(term))) return false;
    if (exclude.some((term) => text.includes(term))) return false;
    if (brandTerms.length > 0 && row.brand !== "exception") {
      if (row.brand === "brand") return false;
      if (brandTerms.some((term) => text.includes(term))) return false;
    }
    return (
      inRange(row.volume, filter.volume) &&
      inRange(row.difficulty, filter.difficulty) &&
      inRange(row.ownRank, filter.ownRank) &&
      inRange(row.bestCompetitorRank, filter.bestCompetitorRank)
    );
  });
}

/** Rows without a value for the sort key come last in both directions. Volume, descending, by default. */
export function sortRows(
  rows: readonly GapRow[],
  key: GapSortKey = "volume",
  direction: "asc" | "desc" = key === "volume" ? "desc" : "asc",
): GapRow[] {
  const factor = direction === "asc" ? 1 : -1;
  const valueOf = (row: GapRow): number | string | null =>
    key === "keyword" ? row.normalizedKeyword : row[key];
  return [...rows].sort((a, b) => {
    const av = valueOf(a);
    const bv = valueOf(b);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av === bv) return 0;
    return (av < bv ? -1 : 1) * factor;
  });
}
