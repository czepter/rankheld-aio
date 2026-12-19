/**
 * Pure maths of the Bing read views: whole-week snapping, weighted positions
 * and deltas. Nothing in here ever sees Google data, and positions are never
 * combined across sources.
 *
 * Bing's weekly rows carry the day Bing sent as their anchor (`period_date`).
 * The anchor is treated as the first day of a seven day week. That is an
 * assumption (the anchor day is not confirmed by Bing's documentation) and it
 * lives in `BING_WEEK_LENGTH_DAYS` and `weekLastDay` only.
 */

export const BING_WEEK_LENGTH_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS;
  return new Date(time).toISOString().slice(0, 10);
}

/** Last day of the week that starts on `anchor`. */
export function weekLastDay(anchor: string): string {
  return addDays(anchor, BING_WEEK_LENGTH_DAYS - 1);
}

/**
 * Bounds on the week anchor for the weeks that lie completely inside
 * `[startDate, endDate]`; null when the period is shorter than a week.
 */
export function wholeWeekAnchorBounds(
  startDate: string,
  endDate: string,
): { from: string; to: string } | null {
  const to = addDays(endDate, -(BING_WEEK_LENGTH_DAYS - 1));
  if (to < startDate) return null;
  return { from: startDate, to };
}

export type WeekSummary = {
  /** Anchors of the whole weeks, ascending. */
  anchors: string[];
  /** First day of the first whole week. */
  from: string | null;
  /** Last day of the last whole week. */
  to: string | null;
  /** Weeks that touch the period but stick out of it. */
  droppedPartial: number;
};

/**
 * Splits the week anchors Bing has near a period into whole weeks (counted)
 * and weeks cut by the period's edge (dropped, never prorated).
 */
export function summarizeWeeks(
  periods: readonly string[],
  startDate: string,
  endDate: string,
): WeekSummary {
  const bounds = wholeWeekAnchorBounds(startDate, endDate);
  const anchors: string[] = [];
  let droppedPartial = 0;
  for (const anchor of [...new Set(periods)].sort()) {
    const last = weekLastDay(anchor);
    if (last < startDate || anchor > endDate) continue;
    if (bounds && anchor >= bounds.from && anchor <= bounds.to) {
      anchors.push(anchor);
    } else {
      droppedPartial += 1;
    }
  }
  return {
    anchors,
    from: anchors[0] ?? null,
    to: anchors.length > 0 ? weekLastDay(anchors[anchors.length - 1]!) : null,
    droppedPartial,
  };
}

/** Earliest anchor that can still touch a period, for loading its weeks. */
export function weekLookbackStart(startDate: string): string {
  return addDays(startDate, -(BING_WEEK_LENGTH_DAYS - 1));
}

export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function roundOrNull(
  value: number | null | undefined,
  decimals: number,
): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  return round(value, decimals);
}

/** Percent with two decimals, as the Google lists; 0 without impressions. */
export function ctrPercent(clicks: number, impressions: number): number {
  return impressions > 0 ? round((clicks / impressions) * 100, 2) : 0;
}

/** Fraction with four decimals, as the Google overview; 0 without impressions. */
export function ctrFraction(clicks: number, impressions: number): number {
  return impressions > 0 ? round(clicks / impressions, 4) : 0;
}

export type Weighted = { value: number | null | undefined; weight: number };

/**
 * Weighted mean over the entries that have a positive value and a positive
 * weight; null when none does. With impressions as the weight this is the
 * impression position, with clicks the click position (rows without clicks
 * carry a 0 position and no weight, so they never pull it down).
 */
export function weightedPosition(entries: readonly Weighted[]): number | null {
  let total = 0;
  let weights = 0;
  for (const { value, weight } of entries) {
    if (value === null || value === undefined) continue;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (!Number.isFinite(weight) || weight <= 0) continue;
    total += value * weight;
    weights += weight;
  }
  return weights > 0 ? total / weights : null;
}

/** Percent change, one decimal; null when there is nothing to compare to. */
export function percentDelta(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return round(((current - previous) / previous) * 100, 1);
}

/** CTR change in percentage points, one decimal. */
export function ctrDeltaPoints(
  current: { clicks: number; impressions: number },
  previous: { clicks: number; impressions: number },
): number | null {
  if (previous.impressions <= 0) return null;
  const now =
    current.impressions > 0 ? current.clicks / current.impressions : 0;
  const before = previous.clicks / previous.impressions;
  return round((now - before) * 100, 1);
}

/** Current minus previous position (negative means better), one decimal. */
export function positionDelta(
  current: number | null,
  previous: number | null,
): number | null {
  if (current === null || previous === null) return null;
  return round(current - previous, 1);
}

/** Previous minus current position, so that positive means better, one decimal. */
export function rankChange(
  current: number | null,
  previous: number | null,
): number | null {
  if (current === null || previous === null) return null;
  return round(previous - current, 1);
}

/** Position for the wire: two decimals. */
export function wirePosition(value: number | null | undefined): number | null {
  return roundOrNull(value, 2);
}
