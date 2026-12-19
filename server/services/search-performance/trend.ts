import {
  addDays,
  BING_WEEK_LENGTH_DAYS,
} from "#server/services/bing/aggregate";
import type { WeeklyBounds } from "#server/services/bing/read";

/** Rows Google may add to a combined list before the cap is applied. */
export const GOOGLE_COMBINED_LIMIT = 5000;

/**
 * The two whole weeks Bing's 7-day trend compares: the newest week Bing has
 * and the week before it. Null while Bing has no week at all.
 */
export function bingTrendBounds(
  lastPeriod: string | null,
): { last: WeeklyBounds; before: WeeklyBounds } | null {
  if (!lastPeriod) return null;
  const before = addDays(lastPeriod, -BING_WEEK_LENGTH_DAYS);
  return {
    last: { from: lastPeriod, to: lastPeriod },
    before: { from: before, to: before },
  };
}
