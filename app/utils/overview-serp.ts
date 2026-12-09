import type { SerpTrendPoint } from "~~/shared/types/serp-rankings";
import { shiftIsoDay } from "./iso-day";

export type SerpWeekKey = "top1" | "top3" | "top10" | "pagesTop10";

export type SerpWeekOverWeek = {
  value: number | null;
  /** null without a comparable day at least a week before `asOf`. */
  delta: number | null;
  asOf: string | null;
  /** The day `delta` is measured against; null whenever `delta` is. */
  baselineDate: string | null;
};

/**
 * The newest comparable day of a SERP count and its change against the newest
 * comparable day at least seven days earlier. Gap days (null: some result is
 * unknown) are skipped, as the server does for its own window deltas.
 */
export function serpWeekOverWeek(
  trend: readonly SerpTrendPoint[],
  key: SerpWeekKey,
): SerpWeekOverWeek {
  const comparable = trend
    .flatMap((point) => {
      const value = point[key];
      return value === null ? [] : [{ date: point.date, value }];
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const latest = comparable.at(-1);
  if (!latest)
    return { value: null, delta: null, asOf: null, baselineDate: null };

  const weekBefore = shiftIsoDay(latest.date, -7);
  const baseline = comparable.findLast((point) => point.date <= weekBefore);

  return {
    value: latest.value,
    delta: baseline ? latest.value - baseline.value : null,
    asOf: latest.date,
    baselineDate: baseline?.date ?? null,
  };
}
