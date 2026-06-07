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
  const days =
    Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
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
