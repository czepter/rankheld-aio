/**
 * The one choice of the day a view speaks for (RANKH-138).
 *
 * A day with an unknown position is incomplete: its figures are a gap, never
 * zero and never an older position. Tiles and distributions therefore show the
 * newest complete day of their period, and changes compare it with the newest
 * complete day of the comparison period.
 *
 * Pure and framework-free.
 */

/** A day of the SERP trend: no keyword's own position is unknown on it. */
export const isCompleteTrendDay = (point: { unknownCount?: number }): boolean =>
  !point.unknownCount;

/** The newest day `isComplete` accepts; null when there is none. */
export function lastCompleteDay<T extends { date: string }>(
  days: Iterable<T>,
  isComplete: (day: T) => boolean,
): T | null {
  let found: T | null = null;
  for (const day of days) {
    if (isComplete(day) && (!found || day.date > found.date)) found = day;
  }
  return found;
}

/** The newest complete day of a period and of the one it is compared with. */
export function completeDayPair<T extends { date: string }>(
  current: Iterable<T>,
  previous: Iterable<T>,
  isComplete: (day: T) => boolean,
): { day: T | null; before: T | null } {
  return {
    day: lastCompleteDay(current, isComplete),
    before: lastCompleteDay(previous, isComplete),
  };
}
