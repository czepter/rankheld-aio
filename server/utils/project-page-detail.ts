import { pageCheckErrorCode } from "~~/shared/utils/page-check-error";

export type DailyProjectPageTrendRow = {
  date: string;
  clicks: number;
  impressions?: number | null;
  position?: number | null;
};

export type DailyProjectPageQueryRow = {
  date: string;
  query: string;
  clicks: number;
  impressions: number;
  position: number | null;
};

export type ProjectPageQueryRow = {
  id?: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
};

export type ProjectPageTrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  queries: number;
  queriesTop1: number;
  queriesTop3: number;
  queriesTop10: number;
};

export type ProjectPageDetail = {
  queries: ProjectPageQueryRow[];
  trend: ProjectPageTrendPoint[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    queryCount: number;
    queryCountDelta: number;
    top1Count: number;
    top1CountDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  topQuery: ProjectPageQueryRow | null;
  lastDate: string | null;
};

export type ProjectPageStatusEventRow = {
  capturedAt: Date | string;
  statusCode: number | null;
  finalStatusCode?: number | null;
  redirectCount?: number | null;
  xRobotsTag?: string | null;
  redirectChain: unknown;
  finalUrl: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  errorMessage: string | null;
};

export type ProjectPageStatus = {
  firstFoundAt: string | null;
  discoveredVia: string | null;
  statusCode: number | null;
  finalStatusCode: number | null;
  redirectCount: number | null;
  xRobotsTag: string | null;
  redirectChain: string[];
  finalUrl: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  lastStatusCheckAt: string | null;
  statusHistory: Array<{
    checkedAt: string;
    statusCode: number | null;
    finalStatusCode: number | null;
    redirectCount: number | null;
    xRobotsTag: string | null;
    redirectChain: string[];
    finalUrl: string | null;
    canonicalUrl: string | null;
    metaRobots: string | null;
    robotsBlocked: boolean | null;
    errorMessage: string | null;
  }>;
};

type QueryBucket = {
  query: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
};

type TrendBucket = {
  date: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
};

type PageMetrics = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

type PageQueryCoverage = {
  queryCount: number;
  top1Count: number;
  top3Count: number;
  top10Count: number;
};

type DailyQueryBucket = {
  weightedPositionTotal: number;
  weightTotal: number;
};

function toIsoString(value: Date | string | null | undefined) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

function normalizeRedirectChain(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value.filter((entry): entry is string => typeof entry === "string");
}

function isEmptyStatusEvent(event: ProjectPageStatusEventRow) {
  return (
    event.statusCode == null &&
    normalizeRedirectChain(event.redirectChain).length === 0 &&
    !event.finalUrl &&
    !event.canonicalUrl &&
    !event.metaRobots &&
    event.robotsBlocked == null &&
    !event.errorMessage
  );
}

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function buildProjectPageStatus(
  page: {
    firstSeenDate: Date | string | null;
    createdAt: Date | string | null;
    canonicalUrl: string | null;
    metaRobots: string | null;
    robotsBlocked: boolean | null;
    statusCode: number | null;
    finalStatusCode?: number | null;
    redirectCount?: number | null;
    xRobotsTag?: string | null;
    lastStatusCheckAt: Date | string | null;
  },
  discoveredVia: string | null,
  events: ProjectPageStatusEventRow[],
): ProjectPageStatus {
  const statusHistory = events
    .filter((event) => !isEmptyStatusEvent(event))
    .map((event) => ({
      checkedAt: toIsoString(event.capturedAt)!,
      statusCode: event.statusCode,
      finalStatusCode: event.finalStatusCode ?? null,
      redirectCount: event.redirectCount ?? null,
      xRobotsTag: event.xRobotsTag ?? null,
      redirectChain: normalizeRedirectChain(event.redirectChain),
      finalUrl: event.finalUrl,
      canonicalUrl: event.canonicalUrl,
      metaRobots: event.metaRobots,
      robotsBlocked: event.robotsBlocked,
      // The code only: old rows hold free text that can name internal hosts.
      errorMessage: pageCheckErrorCode(event.errorMessage),
    }));
  const newestEvent = statusHistory[0];
  const newestWebsiteEvent = statusHistory.find(
    (event) => event.statusCode !== null,
  );

  return {
    firstFoundAt:
      toIsoString(page.firstSeenDate) ?? toIsoString(page.createdAt),
    discoveredVia,
    statusCode: newestWebsiteEvent?.statusCode ?? page.statusCode,
    finalStatusCode: page.finalStatusCode ?? null,
    redirectCount: page.redirectCount ?? null,
    xRobotsTag: page.xRobotsTag ?? null,
    redirectChain: newestWebsiteEvent?.redirectChain ?? [],
    finalUrl: newestWebsiteEvent?.finalUrl ?? null,
    canonicalUrl: page.canonicalUrl ?? newestWebsiteEvent?.canonicalUrl ?? null,
    metaRobots: page.metaRobots ?? newestWebsiteEvent?.metaRobots ?? null,
    robotsBlocked:
      page.robotsBlocked ?? newestWebsiteEvent?.robotsBlocked ?? null,
    lastStatusCheckAt:
      toIsoString(page.lastStatusCheckAt) ?? newestEvent?.checkedAt ?? null,
    statusHistory,
  };
}

export function aggregateProjectPageDetail(
  trendRows: DailyProjectPageTrendRow[],
  queryRows: DailyProjectPageQueryRow[],
  comparisonTrendRows: DailyProjectPageTrendRow[] = [],
  comparisonQueryRows: DailyProjectPageQueryRow[] = [],
): ProjectPageDetail {
  const trendMap = new Map<string, TrendBucket>();

  for (const row of trendRows) {
    const existing = trendMap.get(row.date);
    const clicks = toNumber(row.clicks);
    const impressions = toNumber(row.impressions);
    const position = toNullableNumber(row.position);
    const weight = Math.max(impressions, 1);
    const weightedPosition = position !== null ? position * weight : 0;
    const weightTotal = position !== null ? weight : 0;

    if (existing) {
      existing.clicks += clicks;
      existing.impressions += impressions;
      existing.weightedPositionTotal += weightedPosition;
      existing.weightTotal += weightTotal;
    } else {
      trendMap.set(row.date, {
        date: row.date,
        clicks,
        impressions,
        weightedPositionTotal: weightedPosition,
        weightTotal,
      });
    }
  }

  const queryMap = new Map<string, QueryBucket>();
  const dailyQueryMap = new Map<string, Map<string, DailyQueryBucket>>();

  for (const row of queryRows) {
    if (!queryMap.has(row.query)) {
      queryMap.set(row.query, {
        query: row.query,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
      });
    }

    const bucket = queryMap.get(row.query)!;
    const clicks = toNumber(row.clicks);
    const impressions = toNumber(row.impressions);
    const position = toNullableNumber(row.position);
    const weight = Math.max(impressions, 1);
    const dailyQueries =
      dailyQueryMap.get(row.date) ?? new Map<string, DailyQueryBucket>();
    const dailyQuery = dailyQueries.get(row.query) ?? {
      weightedPositionTotal: 0,
      weightTotal: 0,
    };

    bucket.clicks += clicks;
    bucket.impressions += impressions;
    if (position !== null) {
      bucket.weightedPositionTotal += position * weight;
      bucket.weightTotal += weight;
      dailyQuery.weightedPositionTotal += position * weight;
      dailyQuery.weightTotal += weight;
    }

    dailyQueries.set(row.query, dailyQuery);
    dailyQueryMap.set(row.date, dailyQueries);

    if (!trendMap.has(row.date)) {
      trendMap.set(row.date, {
        date: row.date,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
      });
    }
  }

  const trend = Array.from(trendMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((bucket) => {
      const dailyQueries = Array.from(
        dailyQueryMap.get(bucket.date)?.values() ?? [],
      );
      const dailyPositions = dailyQueries
        .map((query) =>
          query.weightTotal > 0
            ? query.weightedPositionTotal / query.weightTotal
            : null,
        )
        .filter((position): position is number => position !== null);

      return {
        date: bucket.date,
        clicks: bucket.clicks,
        impressions: bucket.impressions,
        ctr:
          bucket.impressions > 0
            ? Math.round((bucket.clicks / bucket.impressions) * 10000) / 10000
            : 0,
        position:
          bucket.weightTotal > 0
            ? Math.round(
                (bucket.weightedPositionTotal / bucket.weightTotal) * 100,
              ) / 100
            : 0,
        queries: dailyQueries.length,
        queriesTop1: dailyPositions.filter((position) => position <= 1).length,
        queriesTop3: dailyPositions.filter((position) => position <= 3).length,
        queriesTop10: dailyPositions.filter((position) => position <= 10)
          .length,
      };
    });
  const queries = Array.from(queryMap.values())
    .map((bucket) => {
      const position =
        bucket.weightTotal > 0
          ? bucket.weightedPositionTotal / bucket.weightTotal
          : null;
      const comparisonPosition = averageQueryPosition(
        comparisonQueryRows,
        bucket.query,
      );
      const change =
        position === null
          ? null
          : comparisonPosition !== null
            ? comparisonPosition - position
            : 0;

      return {
        query: bucket.query,
        clicks: bucket.clicks,
        impressions: bucket.impressions,
        ctr:
          bucket.impressions > 0
            ? Math.round((bucket.clicks / bucket.impressions) * 100 * 100) / 100
            : 0,
        position: position === null ? null : Math.round(position * 100) / 100,
        change: change === null ? null : Math.round(change * 10) / 10,
      };
    })
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  const metrics = summarizePageMetrics(trendRows);
  const comparisonMetrics = summarizePageMetrics(comparisonTrendRows);
  const coverage = summarizePageQueryCoverage(queries);
  const comparisonCoverage =
    summarizePageQueryCoverageFromDailyRows(comparisonQueryRows);

  return {
    queries,
    trend,
    deltas: {
      clicks: percentageDelta(metrics.clicks, comparisonMetrics.clicks),
      impressions: percentageDelta(
        metrics.impressions,
        comparisonMetrics.impressions,
      ),
      ctr: Math.round((metrics.ctr - comparisonMetrics.ctr) * 100) / 100,
      position:
        metrics.position !== null && comparisonMetrics.position !== null
          ? Math.round((metrics.position - comparisonMetrics.position) * 10) /
            10
          : 0,
    },
    coverage: {
      queryCount: coverage.queryCount,
      queryCountDelta: coverage.queryCount - comparisonCoverage.queryCount,
      top1Count: coverage.top1Count,
      top1CountDelta: coverage.top1Count - comparisonCoverage.top1Count,
      top3Count: coverage.top3Count,
      top3CountDelta: coverage.top3Count - comparisonCoverage.top3Count,
      top10Count: coverage.top10Count,
      top10CountDelta: coverage.top10Count - comparisonCoverage.top10Count,
    },
    topQuery: queries[0] ?? null,
    lastDate: trend.at(-1)?.date ?? null,
  };
}

function percentageDelta(current: number, previous: number) {
  if (previous <= 0) return null;

  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function averageQueryPosition(
  rows: DailyProjectPageQueryRow[],
  query: string,
): number | null {
  let weightedPositionTotal = 0;
  let weightTotal = 0;

  for (const row of rows) {
    if (row.query !== query) continue;

    const position = toNullableNumber(row.position);
    if (position === null) continue;

    const weight = Math.max(toNumber(row.impressions), 1);
    weightedPositionTotal += position * weight;
    weightTotal += weight;
  }

  return weightTotal > 0 ? weightedPositionTotal / weightTotal : null;
}

function summarizePageMetrics(rows: DailyProjectPageTrendRow[]): PageMetrics {
  let clicks = 0;
  let impressions = 0;
  let weightedPositionTotal = 0;
  let weightTotal = 0;

  for (const row of rows) {
    const rowClicks = toNumber(row.clicks);
    const rowImpressions = toNumber(row.impressions);
    const position = toNullableNumber(row.position);
    const weight = Math.max(rowImpressions, 1);

    clicks += rowClicks;
    impressions += rowImpressions;

    if (position !== null) {
      weightedPositionTotal += position * weight;
      weightTotal += weight;
    }
  }

  return {
    clicks,
    impressions,
    ctr:
      impressions > 0
        ? Math.round((clicks / impressions) * 100 * 100) / 100
        : 0,
    position:
      weightTotal > 0
        ? Math.round((weightedPositionTotal / weightTotal) * 100) / 100
        : null,
  };
}

function summarizePageQueryCoverage(
  queries: ProjectPageQueryRow[],
): PageQueryCoverage {
  const positionedQueries = queries.filter(
    (query) => typeof query.position === "number",
  );

  return {
    queryCount: queries.length,
    top1Count: positionedQueries.filter((query) => query.position! <= 1).length,
    top3Count: positionedQueries.filter((query) => query.position! <= 3).length,
    top10Count: positionedQueries.filter((query) => query.position! <= 10)
      .length,
  };
}

function summarizePageQueryCoverageFromDailyRows(
  rows: DailyProjectPageQueryRow[],
): PageQueryCoverage {
  const queryBuckets = new Map<
    string,
    {
      weightedPositionTotal: number;
      weightTotal: number;
    }
  >();

  for (const row of rows) {
    const bucket = queryBuckets.get(row.query) ?? {
      weightedPositionTotal: 0,
      weightTotal: 0,
    };

    const position = toNullableNumber(row.position);
    if (position !== null) {
      const weight = Math.max(toNumber(row.impressions), 1);
      bucket.weightedPositionTotal += position * weight;
      bucket.weightTotal += weight;
    }

    queryBuckets.set(row.query, bucket);
  }

  const positions = Array.from(queryBuckets.values())
    .map((bucket) =>
      bucket.weightTotal > 0
        ? bucket.weightedPositionTotal / bucket.weightTotal
        : null,
    )
    .filter((position): position is number => position !== null);

  return {
    queryCount: queryBuckets.size,
    top1Count: positions.filter((position) => position <= 1).length,
    top3Count: positions.filter((position) => position <= 3).length,
    top10Count: positions.filter((position) => position <= 10).length,
  };
}
