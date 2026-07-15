import { normalizeProjectKeywordQuery } from "./keyword-query-normalize";

/**
 * The technical SERP tracking unit (see docs/superpowers/specs/
 * 2026-07-15-serp-rank-tracker-suite-design.md §3.1). A keyword is measured once
 * per (normalized keyword × location × language × device) and shared across every
 * project that tracks the same term — so identical keywords must collapse to one
 * unit. Keyword normalization reuses the canonical GSC normalizer so a term
 * groups identically everywhere.
 */
export type SerpKeywordDevice = "desktop" | "mobile";

export const SERP_KEYWORD_DEVICES: readonly SerpKeywordDevice[] = [
  "desktop",
  "mobile",
];

export function isSerpKeywordDevice(
  value: unknown,
): value is SerpKeywordDevice {
  return value === "desktop" || value === "mobile";
}

export function normalizeSerpKeyword(keyword: string): string {
  return normalizeProjectKeywordQuery(keyword);
}

export type SerpKeywordUnit = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
};

/**
 * Stable key for a technical unit — used for in-memory dedup before enqueue and
 * as the DataForSEO reconciliation tag prefix.
 */
export function serpKeywordUnitKey(unit: SerpKeywordUnit): string {
  return [
    unit.normalizedKeyword,
    unit.locationCode,
    unit.languageCode,
    unit.device,
  ].join("");
}

/**
 * Collapse a list of requested units to the distinct technical units that
 * actually need a SERP fetch. This is the cost lever: N projects requesting the
 * same term produce ONE unit.
 */
export function dedupeSerpKeywordUnits<T extends SerpKeywordUnit>(
  units: readonly T[],
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const unit of units) {
    const key = serpKeywordUnitKey(unit);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(unit);
  }
  return result;
}
