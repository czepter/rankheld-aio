/**
 * "Today", "yesterday", "3 days ago" by calendar day, not by elapsed hours: a
 * check at 05:05 still reads "today" at 22:17, and one from the evening before
 * reads "yesterday" the next morning.
 *
 * The day boundaries are those of `timeZone`, so the caller chooses whose
 * midnight counts. Never pass a default: the server runs in UTC, the reader
 * does not, and a label computed on both sides would disagree.
 */

/** Whole days since 1970-01-01 of the calendar date `at` has in `timeZone`. */
function localDayNumber(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(at);
  const part = (type: string) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000;
}

/**
 * The calendar days from `then` to `now` in `timeZone`, never negative: a
 * moment a little ahead of the clock (skew between server and reader) counts
 * as today.
 */
export function daysAgo(then: Date, now: Date, timeZone: string): number {
  return Math.max(
    0,
    localDayNumber(now, timeZone) - localDayNumber(then, timeZone),
  );
}

/** The relative day in the page's language ("heute", "gestern", "today"). */
export function relativeDayLabel(
  then: Date,
  now: Date,
  timeZone: string,
  locale: string,
): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    -daysAgo(then, now, timeZone),
    "day",
  );
}
