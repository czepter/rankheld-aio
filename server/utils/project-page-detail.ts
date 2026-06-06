export type DailyProjectPageTrendRow = {
  date: string;
  clicks: number;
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

export type ProjectPageDetail = {
  queries: ProjectPageQueryRow[];
  trend: DailyProjectPageTrendRow[];
  coverage: {
    queryCount: number;
    top1Count: number;
    top3Count: number;
    top10Count: number;
  };
  topQuery: ProjectPageQueryRow | null;
  lastDate: string | null;
};

export type ProjectPageStatusEventRow = {
  capturedAt: Date | string;
  statusCode: number | null;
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
  redirectChain: string[];
  finalUrl: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  lastStatusCheckAt: string | null;
  statusHistory: Array<{
    checkedAt: string;
    statusCode: number | null;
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
  recentWeightedPositionTotal: number;
  recentWeightTotal: number;
  previousWeightedPositionTotal: number;
  previousWeightTotal: number;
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

export function buildProjectPageStatus(
  page: {
    firstSeenDate: Date | string | null;
    createdAt: Date | string | null;
    canonicalUrl: string | null;
    metaRobots: string | null;
    robotsBlocked: boolean | null;
    statusCode: number | null;
    lastStatusCheckAt: Date | string | null;
  },
  discoveredVia: string | null,
  events: ProjectPageStatusEventRow[],
): ProjectPageStatus {
  const statusHistory = events.map((event) => ({
    checkedAt: toIsoString(event.capturedAt)!,
    statusCode: event.statusCode,
    redirectChain: normalizeRedirectChain(event.redirectChain),
    finalUrl: event.finalUrl,
    canonicalUrl: event.canonicalUrl,
    metaRobots: event.metaRobots,
    robotsBlocked: event.robotsBlocked,
    errorMessage: event.errorMessage,
  }));
  const newestEvent = statusHistory[0];

  return {
    firstFoundAt:
      toIsoString(page.firstSeenDate) ?? toIsoString(page.createdAt),
    discoveredVia,
    statusCode: page.statusCode ?? newestEvent?.statusCode ?? null,
    redirectChain: newestEvent?.redirectChain ?? [],
    finalUrl: newestEvent?.finalUrl ?? null,
    canonicalUrl: page.canonicalUrl ?? newestEvent?.canonicalUrl ?? null,
    metaRobots: page.metaRobots ?? newestEvent?.metaRobots ?? null,
    robotsBlocked: page.robotsBlocked ?? newestEvent?.robotsBlocked ?? null,
    lastStatusCheckAt:
      toIsoString(page.lastStatusCheckAt) ?? newestEvent?.checkedAt ?? null,
    statusHistory,
  };
}

export function aggregateProjectPageDetail(
  trendRows: DailyProjectPageTrendRow[],
  queryRows: DailyProjectPageQueryRow[],
  recentSince: string,
  previousSince: string,
): ProjectPageDetail {
  const trendMap = new Map<string, DailyProjectPageTrendRow>();

  for (const row of trendRows) {
    const existing = trendMap.get(row.date);

    if (existing) {
      existing.clicks += row.clicks || 0;
    } else {
      trendMap.set(row.date, {
        date: row.date,
        clicks: row.clicks || 0,
      });
    }
  }

  const queryMap = new Map<string, QueryBucket>();

  for (const row of queryRows) {
    if (!queryMap.has(row.query)) {
      queryMap.set(row.query, {
        query: row.query,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
        recentWeightedPositionTotal: 0,
        recentWeightTotal: 0,
        previousWeightedPositionTotal: 0,
        previousWeightTotal: 0,
      });
    }

    const bucket = queryMap.get(row.query)!;
    const weight = Math.max(row.impressions || 0, 1);

    bucket.clicks += row.clicks || 0;
    bucket.impressions += row.impressions || 0;
    if (typeof row.position === "number") {
      bucket.weightedPositionTotal += row.position * weight;
      bucket.weightTotal += weight;

      if (row.date >= recentSince) {
        bucket.recentWeightedPositionTotal += row.position * weight;
        bucket.recentWeightTotal += weight;
      } else if (row.date >= previousSince) {
        bucket.previousWeightedPositionTotal += row.position * weight;
        bucket.previousWeightTotal += weight;
      }
    }
  }

  const trend = Array.from(trendMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const queries = Array.from(queryMap.values())
    .map((bucket) => {
      const position =
        bucket.weightTotal > 0
          ? bucket.weightedPositionTotal / bucket.weightTotal
          : null;
      const recentPosition =
        bucket.recentWeightTotal > 0
          ? bucket.recentWeightedPositionTotal / bucket.recentWeightTotal
          : null;
      const previousPosition =
        bucket.previousWeightTotal > 0
          ? bucket.previousWeightedPositionTotal / bucket.previousWeightTotal
          : null;
      const change =
        position === null
          ? null
          : recentPosition !== null && previousPosition !== null
            ? previousPosition - recentPosition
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
    .sort((a, b) => b.clicks - a.clicks);

  return {
    queries,
    trend,
    coverage: {
      queryCount: queries.length,
      top1Count: queries.filter(
        (query) => typeof query.position === "number" && query.position <= 1,
      ).length,
      top3Count: queries.filter(
        (query) => typeof query.position === "number" && query.position <= 3,
      ).length,
      top10Count: queries.filter(
        (query) => typeof query.position === "number" && query.position <= 10,
      ).length,
    },
    topQuery: queries[0] ?? null,
    lastDate: trend.at(-1)?.date ?? null,
  };
}
