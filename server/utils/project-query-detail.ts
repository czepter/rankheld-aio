import {
  aggregateProjectPages,
  createProjectPageCanonicalResolver,
  type DailyProjectPageRow,
  type ProjectPageIdentity,
  type ProjectPageRow,
} from "./project-pages";

export type DailyProjectQueryTrendRow = {
  date: string;
  clicks: number;
  impressions?: number | null;
  position?: number | null;
};

export type HistoricalProjectQueryPageRow = DailyProjectPageRow & {
  date: string;
};

export type HistoricalProjectQueryPage = ProjectPageRow & {
  lastDate: string;
};

export type ProjectQueryDetail = {
  pages: ProjectPageRow[];
  historicalPages: HistoricalProjectQueryPage[];
  trend: DailyProjectQueryTrendRow[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    pageCount: number;
    pageCountDelta: number;
    bestPosition: number | null;
    bestPositionDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  bestPage: ProjectPageRow | null;
  lastDate: string | null;
};

type ProjectQueryMetrics = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

type ProjectQueryCoverage = {
  pageCount: number;
  bestPosition: number | null;
  top3Count: number;
  top10Count: number;
};

type TrendBucket = {
  date: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
  hasImpressions: boolean;
  hasPosition: boolean;
};

export function aggregateProjectQueryDetail(
  trendRows: DailyProjectQueryTrendRow[],
  pageRows: DailyProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
  historicalPageRows: HistoricalProjectQueryPageRow[] = [],
  comparisonTrendRows: DailyProjectQueryTrendRow[] = [],
  comparisonPageRows: DailyProjectPageRow[] = [],
): ProjectQueryDetail {
  const trendMap = new Map<string, TrendBucket>();

  for (const row of trendRows) {
    const existing = trendMap.get(row.date);
    const clicks = row.clicks || 0;
    const impressions = row.impressions || 0;
    const weight = Math.max(impressions, 1);
    const weightedPosition =
      typeof row.position === "number" ? row.position * weight : 0;
    const weightTotal = typeof row.position === "number" ? weight : 0;

    if (existing) {
      existing.clicks += clicks;
      existing.impressions += impressions;
      existing.weightedPositionTotal += weightedPosition;
      existing.weightTotal += weightTotal;
      existing.hasImpressions =
        existing.hasImpressions || row.impressions !== undefined;
      existing.hasPosition =
        existing.hasPosition || typeof row.position === "number";
    } else {
      trendMap.set(row.date, {
        date: row.date,
        clicks,
        impressions,
        weightedPositionTotal: weightedPosition,
        weightTotal,
        hasImpressions: row.impressions !== undefined,
        hasPosition: typeof row.position === "number",
      });
    }
  }

  const trend = Array.from(trendMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((bucket) => {
      const point: DailyProjectQueryTrendRow = {
        date: bucket.date,
        clicks: bucket.clicks,
      };

      if (bucket.hasImpressions) {
        point.impressions = bucket.impressions;
      }
      if (bucket.hasPosition) {
        point.position =
          bucket.weightTotal > 0
            ? Math.round(
                (bucket.weightedPositionTotal / bucket.weightTotal) * 100,
              ) / 100
            : null;
      }

      return point;
    });
  const pages = aggregateProjectPages(pageRows, pageIdentities);
  const comparisonPages = aggregateProjectPages(
    comparisonPageRows,
    pageIdentities,
  );
  const activePageIds = new Set(pages.map((page) => page.id));
  const historicalPageLastDates = new Map<string, string>();
  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );
  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  const canonicalResolver =
    historicalPageRows.length > 0
      ? createProjectPageCanonicalResolver(pageIdentities)
      : null;
  for (const row of historicalPageRows) {
    const identity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);

    if (!identity) continue;

    const canonicalIdentity = canonicalResolver!.resolveCanonical(identity);
    const existingDate = historicalPageLastDates.get(canonicalIdentity.cuid);
    if (!existingDate || row.date > existingDate) {
      historicalPageLastDates.set(canonicalIdentity.cuid, row.date);
    }
  }

  const historicalPages = aggregateProjectPages(
    historicalPageRows,
    pageIdentities,
  )
    .filter((page) => !activePageIds.has(page.id))
    .map((page) => ({
      ...page,
      lastDate: historicalPageLastDates.get(page.id) ?? "",
    }))
    .sort((a, b) => {
      const dateComparison = b.lastDate.localeCompare(a.lastDate);
      return dateComparison === 0 ? b.clicks - a.clicks : dateComparison;
    });
  const bestPage = pages.some((page) => typeof page.position === "number")
    ? [...pages]
        .filter((page) => typeof page.position === "number")
        .sort((a, b) => a.position! - b.position!)[0]!
    : null;
  const metrics = summarizeQueryMetrics(trendRows);
  const comparisonMetrics = summarizeQueryMetrics(comparisonTrendRows);
  const coverage = summarizeQueryCoverage(pages);
  const comparisonCoverage = summarizeQueryCoverage(comparisonPages);

  return {
    pages,
    historicalPages,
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
      pageCount: coverage.pageCount,
      pageCountDelta: coverage.pageCount - comparisonCoverage.pageCount,
      bestPosition: coverage.bestPosition,
      bestPositionDelta:
        coverage.bestPosition !== null &&
        comparisonCoverage.bestPosition !== null
          ? Math.round(
              (coverage.bestPosition - comparisonCoverage.bestPosition) * 10,
            ) / 10
          : 0,
      top3Count: coverage.top3Count,
      top3CountDelta: coverage.top3Count - comparisonCoverage.top3Count,
      top10Count: coverage.top10Count,
      top10CountDelta: coverage.top10Count - comparisonCoverage.top10Count,
    },
    bestPage,
    lastDate: trend.at(-1)?.date ?? null,
  };
}

function percentageDelta(current: number, previous: number) {
  if (previous <= 0) return null;

  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function summarizeQueryMetrics(
  rows: DailyProjectQueryTrendRow[],
): ProjectQueryMetrics {
  let clicks = 0;
  let impressions = 0;
  let weightedPositionTotal = 0;
  let weightTotal = 0;

  for (const row of rows) {
    const rowClicks = Number(row.clicks ?? 0);
    const rowImpressions = Number(row.impressions ?? 0);
    const weight = Math.max(rowImpressions, 1);

    clicks += Number.isFinite(rowClicks) ? rowClicks : 0;
    impressions += Number.isFinite(rowImpressions) ? rowImpressions : 0;

    if (typeof row.position === "number") {
      weightedPositionTotal += row.position * weight;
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

function summarizeQueryCoverage(pages: ProjectPageRow[]): ProjectQueryCoverage {
  const positionedPages = pages.filter(
    (page) => typeof page.position === "number",
  );

  return {
    pageCount: pages.length,
    bestPosition:
      positionedPages.length > 0
        ? Math.min(...positionedPages.map((page) => page.position!))
        : null,
    top3Count: positionedPages.filter((page) => page.position! <= 3).length,
    top10Count: positionedPages.filter((page) => page.position! <= 10).length,
  };
}
