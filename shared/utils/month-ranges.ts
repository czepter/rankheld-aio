/** Consecutive calendar-month ranges covering `[first, last]` (ISO dates, inclusive). */
export function monthRanges(
  first: string,
  last: string,
): { startDate: string; endDate: string }[] {
  const ranges: { startDate: string; endDate: string }[] = [];
  let cursor = first;
  while (cursor <= last) {
    const monthEnd = new Date(
      Date.UTC(Number(cursor.slice(0, 4)), Number(cursor.slice(5, 7)), 0),
    )
      .toISOString()
      .slice(0, 10);
    const end = monthEnd < last ? monthEnd : last;
    ranges.push({ startDate: cursor, endDate: end });
    const next = new Date(`${end}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next.toISOString().slice(0, 10);
  }
  return ranges;
}
