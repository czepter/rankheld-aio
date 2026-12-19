/**
 * Pure maths of the combined Search Performance overview (Google, Bing, both).
 *
 * Rules (binding for the Uebersicht and the project overview card):
 * - clicks and impressions are summed; the CTR is summed clicks over summed
 *   impressions
 * - a position of two sources is the impression-weighted mean
 * - keyword and page counts run over the UNION of the normalized keys: a key
 *   counts once, and its position for the top-N buckets is the
 *   impression-weighted mean of the best positions of the sources that have it
 * - "new" means new in either source and not seen in the other one before the
 *   period
 *
 * Nothing in here touches the database.
 */

import {
  ctrFraction,
  round,
  weightedPosition,
} from "#server/services/bing/aggregate";
import type { SearchPerformanceTrendPoint } from "~~/shared/types/search-performance";

export type KeyStat = {
  key: string;
  clicks: number;
  impressions: number;
  /** Smallest position of the window; null when the source sent none. */
  bestPosition: number | null;
  /** Impression-weighted position of the window. */
  impressionPosition: number | null;
};

export type RawKeyStat = {
  key: string;
  clicks: unknown;
  impressions: unknown;
  bestPosition: unknown;
  impressionPosition: unknown;
};

export type ReachCounts = {
  top1: number;
  top3: number;
  top10: number;
  total: number;
};

export const EMPTY_REACH: ReachCounts = {
  top1: 0,
  top3: 0,
  top10: 0,
  total: 0,
};

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Raw rows of one source into one stat per normalized key. Rows whose key
 * normalizes to the same value (two URL spellings of one page) are merged.
 * `normalize` returns null for a key that cannot be normalized, such rows
 * are skipped.
 */
export function mergeKeyStats(
  rows: Iterable<RawKeyStat>,
  normalize: (key: string) => string | null,
): Map<string, KeyStat> {
  const merged = new Map<
    string,
    KeyStat & { positionWeights: number; positionTotal: number }
  >();
  for (const row of rows) {
    const key = normalize(row.key);
    if (!key) continue;
    const clicks = num(row.clicks);
    const impressions = num(row.impressions);
    const best = numOrNull(row.bestPosition);
    const position = numOrNull(row.impressionPosition);
    const existing = merged.get(key) ?? {
      key,
      clicks: 0,
      impressions: 0,
      bestPosition: null,
      impressionPosition: null,
      positionWeights: 0,
      positionTotal: 0,
    };
    existing.clicks += clicks;
    existing.impressions += impressions;
    if (best !== null && best > 0) {
      existing.bestPosition =
        existing.bestPosition === null
          ? best
          : Math.min(existing.bestPosition, best);
    }
    if (position !== null && position > 0 && impressions > 0) {
      existing.positionTotal += position * impressions;
      existing.positionWeights += impressions;
    }
    merged.set(key, existing);
  }
  const result = new Map<string, KeyStat>();
  for (const [key, stat] of merged) {
    result.set(key, {
      key: stat.key,
      clicks: stat.clicks,
      impressions: stat.impressions,
      bestPosition: stat.bestPosition,
      impressionPosition:
        stat.positionWeights > 0
          ? stat.positionTotal / stat.positionWeights
          : null,
    });
  }
  return result;
}

/** Position of a key that exists in two sources (weighted by impressions). */
export function combineBestPosition(
  google: Pick<KeyStat, "bestPosition" | "impressions"> | undefined,
  bing: Pick<KeyStat, "bestPosition" | "impressions"> | undefined,
): number | null {
  const weighted = weightedPosition([
    { value: google?.bestPosition, weight: google?.impressions ?? 0 },
    { value: bing?.bestPosition, weight: bing?.impressions ?? 0 },
  ]);
  return weighted ?? google?.bestPosition ?? bing?.bestPosition ?? null;
}

function bucketsOf(position: number | null): Omit<ReachCounts, "total"> {
  return {
    top1: position !== null && position <= 1 ? 1 : 0,
    top3: position !== null && position <= 3 ? 1 : 0,
    top10: position !== null && position <= 10 ? 1 : 0,
  };
}

/**
 * Reach counts over the union of the Google keys (already counted in
 * `google`) and the Bing keys.
 *
 * `googleOverlap` holds the Google stats of the Bing keys Google also has, for
 * the same window. A shared key leaves its Google bucket and enters the
 * bucket of its combined position; a Bing-only key is a new key.
 */
export function unionReach(
  google: ReachCounts,
  googleOverlap: ReadonlyMap<string, KeyStat>,
  bing: ReadonlyMap<string, KeyStat>,
): ReachCounts {
  const result = { ...google };
  for (const [key, bingStat] of bing) {
    const googleStat = googleOverlap.get(key);
    if (googleStat) {
      const before = bucketsOf(googleStat.bestPosition);
      const after = bucketsOf(combineBestPosition(googleStat, bingStat));
      result.top1 += after.top1 - before.top1;
      result.top3 += after.top3 - before.top3;
      result.top10 += after.top10 - before.top10;
    } else {
      const added = bucketsOf(bingStat.bestPosition);
      result.total += 1;
      result.top1 += added.top1;
      result.top3 += added.top3;
      result.top10 += added.top10;
    }
  }
  return result;
}

export type NewCountInput = {
  /** Keys Google counts as new in the window. */
  googleNew: number;
  window: { start: string; end: string };
  /** Anchors of the whole Bing weeks of the window. */
  bingWindow: { from: string; to: string };
  /** All-time first week anchor per Bing key. */
  bingFirst: ReadonlyMap<string, string>;
  /** First seen date per key, for the Bing keys Google also knows. */
  googleFirst: ReadonlyMap<string, string>;
  /** Bing holds weeks before the window, so its first week means something. */
  bingHasEarlier: boolean;
};

/**
 * New in either source, and not seen in the other one before the window.
 * A key counts once however many sources report it.
 */
export function combineNewCount(input: NewCountInput): number {
  const { window, bingWindow } = input;
  let count = input.googleNew;
  if (!input.bingHasEarlier) return count;
  for (const [key, bingFirst] of input.bingFirst) {
    const googleFirst = input.googleFirst.get(key);
    const googleInWindow =
      googleFirst !== undefined &&
      googleFirst >= window.start &&
      googleFirst <= window.end;
    if (googleInWindow && bingFirst < window.start) {
      // Google counted it as new, but Bing saw it before the window.
      count -= 1;
      continue;
    }
    const bingInWindow =
      bingFirst >= bingWindow.from && bingFirst <= bingWindow.to;
    if (!bingInWindow) continue;
    if (googleFirst === undefined || googleFirst > window.end) count += 1;
  }
  return Math.max(0, count);
}

export type WeeklyKeyRow = {
  anchor: string;
  key: string;
  position: number;
  impressions: number;
};

export type WeekBuckets = { top1: number; top3: number; top10: number };

/** Keys per week of both sources into the top-N counts of the week. */
export function weeklyBucketCounts(
  google: readonly WeeklyKeyRow[],
  bing: readonly WeeklyKeyRow[],
): Map<string, WeekBuckets> {
  type Pair = {
    google?: Pick<KeyStat, "bestPosition" | "impressions">;
    bing?: Pick<KeyStat, "bestPosition" | "impressions">;
  };
  const byAnchor = new Map<string, Map<string, Pair>>();
  const add = (row: WeeklyKeyRow, side: "google" | "bing") => {
    if (!(row.position > 0)) return;
    const keys = byAnchor.get(row.anchor) ?? new Map<string, Pair>();
    const pair = keys.get(row.key) ?? {};
    const existing = pair[side];
    pair[side] = existing
      ? {
          bestPosition: Math.min(
            existing.bestPosition ?? row.position,
            row.position,
          ),
          impressions: existing.impressions + row.impressions,
        }
      : { bestPosition: row.position, impressions: row.impressions };
    keys.set(row.key, pair);
    byAnchor.set(row.anchor, keys);
  };
  for (const row of google) add(row, "google");
  for (const row of bing) add(row, "bing");

  const result = new Map<string, WeekBuckets>();
  for (const [anchor, keys] of byAnchor) {
    const counts: WeekBuckets = { top1: 0, top3: 0, top10: 0 };
    for (const pair of keys.values()) {
      const buckets = bucketsOf(combineBestPosition(pair.google, pair.bing));
      counts.top1 += buckets.top1;
      counts.top3 += buckets.top3;
      counts.top10 += buckets.top10;
    }
    result.set(anchor, counts);
  }
  return result;
}

export type DayInput = {
  date: string;
  clicks: number;
  impressions: number;
};

export function emptyTrendPoint(
  date: string,
  clicks = 0,
  impressions = 0,
): SearchPerformanceTrendPoint {
  return {
    date,
    clicks,
    impressions,
    ctr: ctrFraction(clicks, impressions),
    position: 0,
    keywordsTop1: 0,
    keywordsTop3: 0,
    keywordsTop10: 0,
    pagesTop10: 0,
    newKeywords: 0,
    newPages: 0,
  };
}

/** Daily clicks and impressions of both sources, summed per date. */
export function mergeDailyTraffic(
  google: readonly DayInput[],
  bing: readonly DayInput[],
): SearchPerformanceTrendPoint[] {
  const byDate = new Map<string, { clicks: number; impressions: number }>();
  for (const row of [...google, ...bing]) {
    const entry = byDate.get(row.date) ?? { clicks: 0, impressions: 0 };
    entry.clicks += row.clicks;
    entry.impressions += row.impressions;
    byDate.set(row.date, entry);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) =>
      emptyTrendPoint(date, value.clicks, value.impressions),
    );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function weekEnd(anchor: string): string {
  return new Date(Date.parse(`${anchor}T00:00:00.000Z`) + 6 * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export type WeeklyPointsInput = {
  anchors: readonly string[];
  googleDaily: ReadonlyArray<
    DayInput & { position: number; newKeywords: number; newPages: number }
  >;
  bingDaily: readonly DayInput[];
  /** Bing's weekly query rows: impressions and impression position per week. */
  bingWeekTotals: ReadonlyMap<
    string,
    { impressions: number; position: number | null }
  >;
  keywordBuckets: ReadonlyMap<string, WeekBuckets>;
  pageBuckets: ReadonlyMap<string, WeekBuckets>;
  newKeywords: ReadonlyMap<string, number>;
  newPages: ReadonlyMap<string, number>;
};

/**
 * One point per whole Bing week. Both sources are aggregated to the Bing
 * weeks, so the metrics Bing only has weekly (position, counts) get a real
 * value per week and never a daily one.
 */
export function buildWeeklyPoints(
  input: WeeklyPointsInput,
): SearchPerformanceTrendPoint[] {
  return input.anchors.map((anchor) => {
    const last = weekEnd(anchor);
    const inWeek = (date: string) => date >= anchor && date <= last;
    const google = input.googleDaily.filter((row) => inWeek(row.date));
    const bing = input.bingDaily.filter((row) => inWeek(row.date));
    const clicks =
      google.reduce((sum, row) => sum + row.clicks, 0) +
      bing.reduce((sum, row) => sum + row.clicks, 0);
    const impressions =
      google.reduce((sum, row) => sum + row.impressions, 0) +
      bing.reduce((sum, row) => sum + row.impressions, 0);
    const googlePosition = weightedPosition(
      google.map((row) => ({ value: row.position, weight: row.impressions })),
    );
    const googleImpressions = google.reduce(
      (sum, row) => (row.position > 0 ? sum + row.impressions : sum),
      0,
    );
    const bingWeek = input.bingWeekTotals.get(anchor);
    const position = weightedPosition([
      { value: googlePosition, weight: googleImpressions },
      { value: bingWeek?.position, weight: bingWeek?.impressions ?? 0 },
    ]);
    const keywords = input.keywordBuckets.get(anchor);
    const pages = input.pageBuckets.get(anchor);
    return {
      date: anchor,
      clicks,
      impressions,
      ctr: ctrFraction(clicks, impressions),
      position: position === null ? 0 : round(position, 2),
      keywordsTop1: keywords?.top1 ?? 0,
      keywordsTop3: keywords?.top3 ?? 0,
      keywordsTop10: keywords?.top10 ?? 0,
      pagesTop10: pages?.top10 ?? 0,
      newKeywords: input.newKeywords.get(anchor) ?? 0,
      newPages: input.newPages.get(anchor) ?? 0,
    };
  });
}

export type ListMetrics = {
  clicks: number;
  impressions: number;
  position: number | null;
  /** Positive means better. */
  change: number | null;
};

/** One list row of two sources: sums, weighted position, weighted change. */
export function combineListMetrics(
  google: ListMetrics | null,
  bing: ListMetrics | null,
): ListMetrics {
  const parts = [google, bing].filter((part): part is ListMetrics => !!part);
  const clicks = parts.reduce((sum, part) => sum + part.clicks, 0);
  const impressions = parts.reduce((sum, part) => sum + part.impressions, 0);
  const position = weightedPosition(
    parts.map((part) => ({ value: part.position, weight: part.impressions })),
  );
  const changes = parts.filter((part) => part.change !== null);
  let change: number | null = null;
  if (changes.length > 0) {
    const weight = changes.reduce((sum, part) => sum + part.impressions, 0);
    change =
      weight > 0
        ? changes.reduce(
            (sum, part) => sum + (part.change as number) * part.impressions,
            0,
          ) / weight
        : changes.reduce((sum, part) => sum + (part.change as number), 0) /
          changes.length;
    change = round(change, 1);
  }
  return {
    clicks,
    impressions,
    position:
      position ??
      parts.find((part) => part.position !== null)?.position ??
      null,
    change,
  };
}

/** Combined position from a Google and a Bing position with their weights. */
export function combinePositions(
  entries: ReadonlyArray<{ value: number | null; weight: number }>,
): number | null {
  return weightedPosition(entries);
}
