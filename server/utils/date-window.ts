/**
 * Subtract `days` from an ISO date string (`YYYY-MM-DD`) in UTC, returning the
 * resulting ISO date. Used to put a floor on "historical" hypertable scans so a
 * query never Append-scans every chunk since the beginning of time — scanning
 * dozens of compressed TimescaleDB chunks in one go transiently exhausts kernel
 * memory and fails with `53200 out_of_memory` even when RAM is free.
 */
export function subtractDaysIso(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().split("T")[0] as string;
}

/**
 * The equal-length window immediately preceding `[startDate, endDate]`, used for
 * period-over-period deltas (e.g. how many keywords were active last period).
 */
export function previousWindow(
  startDate: string,
  endDate: string,
): { startDate: string; endDate: string } {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return {
    startDate: subtractDaysIso(startDate, days),
    endDate: subtractDaysIso(startDate, 1),
  };
}

/**
 * How far back a "pages that previously ranked" lookup reaches before the
 * current window. Bounds the chunk count of the historical hypertable scan.
 * Tunable: larger = more history but higher OOM probability on the shared VM.
 */
export const HISTORICAL_PAGE_LOOKBACK_DAYS = 90;

/**
 * Splits `[startDate, endDate]` (both inclusive, `YYYY-MM-DD`) into
 * consecutive windows of at most `days` each, oldest first.
 *
 * This exists for one job: turning a single unbounded statement against a
 * TimescaleDB hypertable into a series of bounded ones. The `53200
 * out_of_memory` failures this codebase has hit are not about total work —
 * they are about how many chunks ONE statement holds open at once. The GSC
 * tables are chunked at 7 days (see 0003_gsc_hypertables_p2.sql), so a
 * two-year property is ~104 chunks in a single Append; a 90-day window is
 * ~14. Same rows touched in the end, a fraction of the peak.
 *
 * Returns `[]` when the range is empty or inverted, so a caller with no data
 * does no work rather than one degenerate pass.
 */
export function splitDateRangeIntoWindows(
  startDate: string,
  endDate: string,
  days: number,
): Array<{ startDate: string; endDate: string }> {
  if (days <= 0) {
    throw new Error(
      `splitDateRangeIntoWindows: days must be positive, got ${days}`,
    );
  }
  if (startDate > endDate) return [];

  const windows: Array<{ startDate: string; endDate: string }> = [];
  let cursor = startDate;

  while (cursor <= endDate) {
    // `days - 1` because both ends are inclusive: a 90-day window starting on
    // day 0 ends on day 89, and the next one starts on day 90. Off by one here
    // would either skip a day between windows (rows silently never linked) or
    // overlap them (harmless but wasteful) — the skip is the dangerous one.
    const windowEnd = addDaysIso(cursor, days - 1);
    windows.push({
      startDate: cursor,
      endDate: windowEnd > endDate ? endDate : windowEnd,
    });
    cursor = addDaysIso(cursor, days);
  }

  return windows;
}

/** Add `days` to an ISO date string (`YYYY-MM-DD`) in UTC. */
export function addDaysIso(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split("T")[0] as string;
}
