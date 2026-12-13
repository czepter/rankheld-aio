/**
 * The exportable table of keyword research, and the filter and sort the page
 * and the export both run (`filterRows`, `sortRows`): at most 500 rows per
 * seed, so neither needs a round trip.
 */

import type {
  KeywordResearchFilter,
  KeywordResearchRow,
  KeywordResearchSortKey,
} from "../types/keyword-research";
import { normalizeSerpKeyword } from "../utils/serp-keyword-normalize";
import type { ExportColumn, ExportTable } from "../utils/table-export";

const column = (
  key: string,
  type: ExportColumn<KeywordResearchRow>["type"],
  value: ExportColumn<KeywordResearchRow>["value"],
): ExportColumn<KeywordResearchRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

export const keywordResearchTable: ExportTable<KeywordResearchRow> = {
  key: "keyword-research",
  columns: [
    column("keyword", "text", (row) => row.keyword),
    column("volume", "integer", (row) => row.volume),
    column("cpc", "decimal", (row) => row.cpc),
    column("competition", "decimal", (row) => row.competition),
    column("difficulty", "integer", (row) => row.difficulty),
    column("intent", "text", (row) => row.intent),
  ],
};

function terms(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((term) => normalizeSerpKeyword(term))
    .filter((term) => term !== "");
}

function inRange(
  value: number | null,
  min: number | undefined,
  max: number | undefined,
): boolean {
  if (min === undefined && max === undefined) return true;
  // A range filter excludes rows without a value for that metric.
  if (value === null) return false;
  return (
    (min === undefined || value >= min) && (max === undefined || value <= max)
  );
}

/**
 * `q` and `exclude` are comma separated; a keyword must contain every `q`
 * term (the "Enthält" box) and none of the `exclude` terms.
 */
export function filterRows(
  rows: readonly KeywordResearchRow[],
  filter: KeywordResearchFilter,
): KeywordResearchRow[] {
  const include = terms(filter.q);
  const exclude = terms(filter.exclude);
  const intents =
    filter.intent && filter.intent.length > 0 ? filter.intent : null;
  return rows.filter((row) => {
    const text = row.normalizedKeyword;
    if (!include.every((term) => text.includes(term))) return false;
    if (exclude.some((term) => text.includes(term))) return false;
    if (!inRange(row.volume, filter.volumeMin, filter.volumeMax)) return false;
    if (!inRange(row.cpc, filter.cpcMin, filter.cpcMax)) return false;
    if (!inRange(row.difficulty, filter.difficultyMin, filter.difficultyMax))
      return false;
    if (intents && (row.intent === null || !intents.includes(row.intent)))
      return false;
    return true;
  });
}

/** Rows without a value for the sort key come last in both directions. */
export function sortRows(
  rows: readonly KeywordResearchRow[],
  key: KeywordResearchSortKey = "volume",
  direction: "asc" | "desc" = "desc",
): KeywordResearchRow[] {
  const factor = direction === "asc" ? 1 : -1;
  const valueOf = (row: KeywordResearchRow): number | string | null =>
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
