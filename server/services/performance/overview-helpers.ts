// Pure helpers moved unchanged from server/api/projects/[cuid]/overview.get.ts
// (Task 4 of the sub-project 2 service-layer plan). No logic changes — only
// relocation. `calculateTrendWindows` is the one exception: it now takes
// `now` as a parameter instead of reading the wall clock itself, so the
// service can thread a single `now` through the whole response instead of
// each helper reading `new Date()` independently. Given callers always pass
// `new Date()` by default, this is behavior-preserving.

export type TopQuery = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

export type TopPage = {
  pageId?: unknown;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

export type TrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type AggregatedTrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  positionWeightTotal: number;
};

export type DailyPerformanceRow = {
  date?: string | Date;
  clicks?: number | null;
  impressions?: number | null;
  position?: number | null;
  positionSum?: number | null;
  positionSampleCount?: number | null;
};

export type RawDailyPerformanceAggregateRow = {
  date: string | Date;
  clicks: unknown;
  impressions: unknown;
  positionSum: unknown;
  positionCount: unknown;
};

export function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function calculatePosition(
  weightedTotal: number | null,
  weightTotal: number | null,
) {
  if (weightedTotal === null) return null;
  if (weightTotal === null || weightTotal === 0) return null;
  return weightedTotal / weightTotal;
}

export function calculatePositionChange(
  recentWeightedPositionTotal: unknown,
  recentWeightTotal: unknown,
  previousWeightedPositionTotal: unknown,
  previousWeightTotal: unknown,
) {
  const recentPosition = calculatePosition(
    toNullableNumber(recentWeightedPositionTotal),
    toNullableNumber(recentWeightTotal),
  );
  const previousPosition = calculatePosition(
    toNullableNumber(previousWeightedPositionTotal),
    toNullableNumber(previousWeightTotal),
  );

  if (recentPosition === null || previousPosition === null) {
    return 0;
  }

  return Math.round((previousPosition - recentPosition) * 10) / 10;
}

/**
 * The two weighted positions `calculatePositionChange` subtracts, for callers
 * that show "before -> after". A window without data is null.
 */
export function calculateRecentAndPreviousPosition(
  recentWeightedPositionTotal: unknown,
  recentWeightTotal: unknown,
  previousWeightedPositionTotal: unknown,
  previousWeightTotal: unknown,
): { recent: number | null; previous: number | null } {
  const rounded = (total: unknown, weight: unknown) => {
    const position = calculatePosition(
      toNullableNumber(total),
      toNullableNumber(weight),
    );
    return position === null ? null : Math.round(position * 10) / 10;
  };

  return {
    recent: rounded(recentWeightedPositionTotal, recentWeightTotal),
    previous: rounded(previousWeightedPositionTotal, previousWeightTotal),
  };
}

export function calculateTrendWindows(now: Date) {
  const recentSince = new Date(now);
  recentSince.setDate(now.getDate() - 7);

  const previousSince = new Date(now);
  previousSince.setDate(now.getDate() - 14);

  return {
    recentSince: recentSince.toISOString().split("T")[0] as string,
    previousSince: previousSince.toISOString().split("T")[0] as string,
  };
}

export function aggregateDailyPerformanceRows(
  rows: readonly DailyPerformanceRow[],
) {
  const totalClicks = rows.reduce(
    (sum: number, row) => sum + (row.clicks || 0),
    0,
  );
  const totalImpressions = rows.reduce(
    (sum: number, row) => sum + (row.impressions || 0),
    0,
  );
  const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const totalPositionSampleCount = rows.reduce(
    (sum: number, row) => sum + toNumber(row.positionSampleCount),
    0,
  );
  const avgPosition =
    totalPositionSampleCount > 0
      ? rows.reduce((sum: number, row) => sum + toNumber(row.positionSum), 0) /
        totalPositionSampleCount
      : 0;

  return {
    totalClicks,
    totalImpressions,
    avgCtr,
    avgPosition,
  };
}

export function normalizeDailyAggregateRows(
  rows: readonly RawDailyPerformanceAggregateRow[],
): DailyPerformanceRow[] {
  return rows.map((row) => ({
    date: String(row.date),
    clicks: toNumber(row.clicks),
    impressions: toNumber(row.impressions),
    positionSum: toNumber(row.positionSum),
    positionSampleCount: toNumber(row.positionCount),
    position: (() => {
      const totalWeight = toNumber(row.positionCount);
      if (!totalWeight) return null;
      return toNumber(row.positionSum) / totalWeight;
    })(),
  }));
}

/**
 * Merge normalized daily rows into one point per date (dailyRows can contain
 * duplicate dates when a caller concatenates chunked query results), then
 * shape each merged point into the wire-facing `TrendPoint`. Moved from
 * server/api/projects/[cuid]/overview.get.ts's inline `trendMap` loop
 * unchanged.
 */
export function buildTrend(rows: readonly DailyPerformanceRow[]): TrendPoint[] {
  const trendMap = new Map<string, AggregatedTrendPoint>();
  rows.forEach((row) => {
    const date = String(row.date);
    const clicks = row.clicks || 0;
    const impressions = row.impressions || 0;
    const positionWeight = impressions > 0 ? impressions : 1;
    const weightedPosition = (row.position || 0) * positionWeight;
    const existing = trendMap.get(date);

    if (existing) {
      existing.clicks += clicks;
      existing.impressions += impressions;
      existing.weightedPositionTotal += weightedPosition;
      existing.positionWeightTotal += positionWeight;
    } else {
      trendMap.set(date, {
        date,
        clicks,
        impressions,
        weightedPositionTotal: weightedPosition,
        positionWeightTotal: positionWeight,
      });
    }
  });

  return Array.from(trendMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((point): TrendPoint => ({
      date: point.date,
      clicks: point.clicks,
      impressions: point.impressions,
      ctr:
        point.impressions > 0
          ? Math.round((point.clicks / point.impressions) * 10000) / 10000
          : 0,
      position:
        point.positionWeightTotal > 0
          ? Math.round(
              (point.weightedPositionTotal / point.positionWeightTotal) * 100,
            ) / 100
          : 0,
    }));
}

export type KeywordQueryLookupRow = {
  cuid: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

/**
 * Shape the SQL top-query rows into the wire-facing query list, appending
 * the synthetic "unassigned" (anonymized) row when it has any clicks or
 * impressions, sorted by clicks descending and capped at 10. Moved from
 * server/api/projects/[cuid]/overview.get.ts's inline `mappedTopQueries` /
 * `mappedUnassignedQuery` construction unchanged.
 */
export function buildTopQueries(
  topQueries: readonly TopQuery[],
  keywordQueryByNormalizedQuery: Map<string, KeywordQueryLookupRow>,
  unassignedQueryText: string,
  unassignedNormalizedQuery: string,
  unassignedClicks: number,
  unassignedImpressions: number,
  normalizeQuery: (query: string) => string,
) {
  const mappedTopQueries = topQueries.map((q) => {
    const keywordQuery = keywordQueryByNormalizedQuery.get(
      normalizeQuery(q.query),
    );

    const id = keywordQuery?.cuid ?? q.query;
    const { recent, previous } = calculateRecentAndPreviousPosition(
      q.recentWeightedPositionTotal,
      q.recentWeightTotal,
      q.previousWeightedPositionTotal,
      q.previousWeightTotal,
    );

    return {
      id,
      query: q.query,
      firstSeenDate: keywordQuery?.firstSeenDate ?? null,
      lastSeenDate: keywordQuery?.lastSeenDate ?? null,
      clicks: toNumber(q.clicks),
      impressions: toNumber(q.impressions),
      ctr:
        toNumber(q.impressions) > 0
          ? Math.round((toNumber(q.clicks) / toNumber(q.impressions)) * 10000) /
            10000
          : 0,
      position: Math.round(toNumber(q.position) * 100) / 100,
      change: calculatePositionChange(
        q.recentWeightedPositionTotal,
        q.recentWeightTotal,
        q.previousWeightedPositionTotal,
        q.previousWeightTotal,
      ),
      recentPosition: recent,
      previousPosition: previous,
    };
  });

  const unassignedKeywordQuery = keywordQueryByNormalizedQuery.get(
    unassignedNormalizedQuery,
  );
  const mappedUnassignedQuery =
    unassignedClicks > 0 || unassignedImpressions > 0
      ? [
          {
            id: unassignedKeywordQuery?.cuid ?? unassignedQueryText,
            query: unassignedQueryText,
            firstSeenDate: unassignedKeywordQuery?.firstSeenDate ?? null,
            lastSeenDate: unassignedKeywordQuery?.lastSeenDate ?? null,
            clicks: unassignedClicks,
            impressions: unassignedImpressions,
            ctr:
              unassignedImpressions > 0
                ? Math.round(
                    (unassignedClicks / unassignedImpressions) * 10000,
                  ) / 10000
                : 0,
            position: null,
            change: null,
            recentPosition: null,
            previousPosition: null,
            isSynthetic: true,
          },
        ]
      : [];

  return [...mappedTopQueries, ...mappedUnassignedQuery]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 10);
}
