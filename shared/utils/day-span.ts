/** The first and last of the days a set of figures comes from (ISO days). */
export type DaySpan = { from: string; to: string };

/** Null without a single day. */
export function daySpan(dates: Iterable<string | null>): DaySpan | null {
  const days = [...dates].filter((date) => date !== null).sort();
  return days.length > 0 ? { from: days[0]!, to: days.at(-1)! } : null;
}
