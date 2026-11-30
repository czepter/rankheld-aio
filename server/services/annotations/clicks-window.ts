import type { AnnotationClicksWindow } from "#server/services/annotations/types";
import { shiftIsoDate } from "#server/services/annotations/window";

/**
 * Property clicks of the 14 days before and after a note, the note's day
 * excluded.
 *
 * Every day is a YYYY-MM-DD string compared as such. A day counts as stored
 * when `gsc_daily` has a row for it: a stored 0 counts, a missing row is never
 * read as 0. The sync asks Search Console for preliminary data too
 * (`dataState: "all"`), so the newest days still change. A day is final only
 * with three newer days behind it.
 */
export const CLICKS_WINDOW_DAYS = 14;
const PRELIMINARY_DAYS = 3;

const daysFrom = (noteDate: string, first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) =>
    shiftIsoDate(noteDate, first + index),
  );

const blank = (
  status: AnnotationClicksWindow["status"],
): AnnotationClicksWindow => ({
  status,
  before: null,
  after: null,
  deltaPercent: null,
  beforeDaysWithData: 0,
  afterDaysWithData: 0,
  afterFinalDays: 0,
  daily: [],
});

/**
 * `clicksByDay` holds the stored days of the project's property, or null when
 * the project has none.
 */
export function buildClicksWindow(
  noteDate: string,
  clicksByDay: ReadonlyMap<string, number> | null,
): AnnotationClicksWindow {
  if (!clicksByDay) return blank("no-property");
  if (clicksByDay.size === 0) return blank("no-data");

  const newest = [...clicksByDay.keys()].reduce((left, right) =>
    left >= right ? left : right,
  );
  const lastFinal = shiftIsoDate(newest, -PRELIMINARY_DAYS);

  const beforeDays = daysFrom(noteDate, -CLICKS_WINDOW_DAYS, -1);
  const afterDays = daysFrom(noteDate, 1, CLICKS_WINDOW_DAYS);
  const stored = (days: string[]) =>
    days.filter((day) => clicksByDay.has(day)).length;
  const sum = (days: string[]) =>
    days.reduce((total, day) => total + clicksByDay.get(day)!, 0);

  const beforeDaysWithData = stored(beforeDays);
  const afterDaysWithData = stored(afterDays);
  const beforeFull = beforeDaysWithData === CLICKS_WINDOW_DAYS;

  const status = ((): AnnotationClicksWindow["status"] => {
    if (afterDays.at(-1)! > lastFinal) {
      /* A final day that is missing before the note will not arrive any more,
         so this window can never be compared. */
      const gap = beforeDays.some(
        (day) => day <= lastFinal && !clicksByDay.has(day),
      );
      return gap ? "incomplete" : "pending";
    }
    if (beforeDaysWithData === 0 && afterDaysWithData === 0) return "no-data";
    return beforeFull && afterDaysWithData === CLICKS_WINDOW_DAYS
      ? "complete"
      : "incomplete";
  })();

  const before =
    beforeFull && beforeDays.at(-1)! <= lastFinal ? sum(beforeDays) : null;
  const after = status === "complete" ? sum(afterDays) : null;

  return {
    status,
    before,
    after,
    deltaPercent:
      after !== null && before !== null && before > 0
        ? /* "|| 0" turns a rounded -0 into 0. */
          Math.round(((after - before) / before) * 100) || 0
        : null,
    beforeDaysWithData,
    afterDaysWithData,
    afterFinalDays: stored(afterDays.filter((day) => day <= lastFinal)),
    daily:
      status === "no-data"
        ? []
        : daysFrom(noteDate, -CLICKS_WINDOW_DAYS, CLICKS_WINDOW_DAYS).map(
            (date) => ({ date, clicks: clicksByDay.get(date) ?? null }),
          ),
  };
}
