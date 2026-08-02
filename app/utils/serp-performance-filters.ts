/**
 * SERP-specific date-range vocabulary, deliberately separate from
 * project-performance-filters.ts (that util is calendar-period +
 * GSC-dimension + compare-mode shaped; nothing in SERP data supports a
 * comparison overlay, and threading it through would carry dead query
 * params). Day-count vocabulary matches the i18n keys serp.detail.range
 * Seven/Ninety/Year, which existed unused before this — see
 * useKeywordRankings.ts's KeywordDetailRange, now driven by AppSerpRangeSwitcher.
 */
export const SERP_RANGE_OPTIONS = ["7d", "90d", "1y"] as const;
export type SerpRange = (typeof SERP_RANGE_OPTIONS)[number];

export const SERP_RANGE_DAYS: Record<SerpRange, number> = {
  "7d": 7,
  "90d": 90,
  "1y": 365,
};

export const DEFAULT_SERP_RANGE: SerpRange = "90d";

export function normalizeSerpRange(value: unknown): SerpRange {
  return typeof value === "string" &&
    (SERP_RANGE_OPTIONS as readonly string[]).includes(value)
    ? (value as SerpRange)
    : DEFAULT_SERP_RANGE;
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** UTC day-count window ending today, inclusive of both bounds. */
export function serpRangeToDateRange(
  range: SerpRange,
  today: Date = new Date(),
): { start: string; end: string } {
  const end = new Date(today);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (SERP_RANGE_DAYS[range] - 1));
  return { start: toIsoDate(start), end: toIsoDate(end) };
}
