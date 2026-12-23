/** The most months one backfill request covers. */
const WINDOW_MONTHS = 3;

export type GscBackfillRange = { startDate: string; endDate: string };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The day `months` calendar months before `today` (UTC ISO days). Clamped to
 * the last day of the target month: 31 May minus 3 months is 28 or 29
 * February, never a day in March.
 */
export function gscBackfillStartDate(today: string, months: number): string {
  const [year, month, day] = today.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const target = month - 1 - months;
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  return isoDay(new Date(Date.UTC(year, target, Math.min(day, lastDay))));
}

/**
 * The configured range cut into windows of at most three months, newest first,
 * without gap or overlap.
 */
export function gscBackfillWindows(
  today: string,
  months: number,
): GscBackfillRange[] {
  const windows: GscBackfillRange[] = [];
  let endDate = today;

  for (let covered = 0; covered < months;) {
    covered = Math.min(covered + WINDOW_MONTHS, months);
    const startDate = gscBackfillStartDate(today, covered);
    windows.push({ startDate, endDate });

    const before = new Date(`${startDate}T00:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    endDate = isoDay(before);
  }

  return windows;
}
