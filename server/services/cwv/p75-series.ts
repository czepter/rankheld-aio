import { addDaysIso, subtractDaysIso } from "#server/utils/date-window";

export type CwvReading = {
  pageId: number;
  capturedAt: Date;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
};

export type CwvP75Point = {
  date: string;
  lcpP75?: number;
  inpP75?: number;
  clsP75?: number;
};

/** Same staleness rule as the CWV report: a page whose newest run is older
 *  than this has no current reading. */
export const CWV_STALE_AFTER_DAYS = 90;

/** 75th percentile, nearest-rank — the definition Core Web Vitals uses. */
export function p75(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.75) - 1)] ?? null;
}

const dayStartMs = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00.000Z`).getTime();

/**
 * One point per day in [startDate, endDate]: the p75 of every page's newest
 * run as of that day — the value the CWV report would have shown then. Runs
 * land monthly, so the value steps on run days and holds in between.
 *
 * `readings` must reach CWV_STALE_AFTER_DAYS before startDate, otherwise the
 * first days miss pages measured before the window.
 *
 * Days without any fresh reading get no point — absent, not zero.
 */
export function buildCwvP75Series(
  readings: readonly CwvReading[],
  startDate: string,
  endDate: string,
): CwvP75Point[] {
  const sorted = readings
    // A run with no metric at all measured nothing; it must not replace an
    // older real reading of the same page.
    .filter((r) => r.lcp != null || r.inp != null || r.cls != null)
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());

  const latestByPage = new Map<number, CwvReading>();
  const points: CwvP75Point[] = [];
  let cursor = 0;

  for (let day = startDate; day <= endDate; day = addDaysIso(day, 1)) {
    const nextDayMs = dayStartMs(addDaysIso(day, 1));
    while (
      cursor < sorted.length &&
      sorted[cursor]!.capturedAt.getTime() < nextDayMs
    ) {
      const reading = sorted[cursor++]!;
      latestByPage.set(reading.pageId, reading);
    }

    const staleBeforeMs = dayStartMs(
      subtractDaysIso(day, CWV_STALE_AFTER_DAYS),
    );
    const fresh = [...latestByPage.values()].filter(
      (r) => r.capturedAt.getTime() >= staleBeforeMs,
    );
    const pick = (key: "lcp" | "inp" | "cls") =>
      p75(fresh.map((r) => r[key]).filter((v): v is number => v != null));

    const lcp = pick("lcp");
    const inp = pick("inp");
    const cls = pick("cls");
    if (lcp === null && inp === null && cls === null) continue;

    const point: CwvP75Point = { date: day };
    if (lcp !== null) point.lcpP75 = Math.round(lcp * 100) / 100;
    if (inp !== null) point.inpP75 = Math.round(inp);
    if (cls !== null) point.clsP75 = Math.round(cls * 1000) / 1000;
    points.push(point);
  }

  return points;
}
