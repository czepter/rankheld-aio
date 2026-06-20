import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  keywordQueries,
  unassignedKeywordDaily,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, and, desc, gte, inArray, lte, ne, sql } from "drizzle-orm";
import {
  mergeRankingTrendCounts,
  rankingPeriodReach,
  type RankingKeywordCountRow,
  type RankingPageCountRow,
  type NewKeywordCountRow,
  type NewPageCountRow,
  type RankingPeriodTotals,
} from "#server/utils/project-performance-ranking-counts";
import { auth } from "#server/utils/auth";
import { mapWithConcurrency } from "#server/utils/concurrency";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { calculateProjectPerformanceKpiDeltas } from "#server/utils/project-performance-kpi-deltas";
import {
  aggregateProjectPagePerformanceRows,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

// Max reach aggregations to run against the GSC hypertables at once. Two stays
// well under the memory ceiling that produces Postgres "Out of memory" errors
// on wide date windows while keeping latency low.
const REACH_QUERY_CONCURRENCY = 2;
const DAILY_METRIC_QUERY_CHUNK_DAYS = 31;

type TopQuery = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

type TopPage = {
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

type TrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

type AggregatedTrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  positionWeightTotal: number;
};

type AggregatedUnassignedKeywordRow = {
  clicks: unknown;
  impressions: unknown;
};

type DailyPerformanceRow = {
  date?: string | Date;
  clicks?: number | null;
  impressions?: number | null;
  position?: number | null;
  positionSum?: number | null;
  positionSampleCount?: number | null;
};

type RawDailyPerformanceAggregateRow = {
  date: string | Date;
  clicks: unknown;
  impressions: unknown;
  positionSum: unknown;
  positionCount: unknown;
};

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function calculatePosition(
  weightedTotal: number | null,
  weightTotal: number | null,
) {
  if (weightedTotal === null) return null;
  if (weightTotal === null || weightTotal === 0) return null;
  return weightedTotal / weightTotal;
}

function calculatePositionChange(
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

function calculateTrendWindows() {
  const now = new Date();

  const recentSince = new Date(now);
  recentSince.setDate(now.getDate() - 7);

  const previousSince = new Date(now);
  previousSince.setDate(now.getDate() - 14);

  return {
    recentSince: recentSince.toISOString().split("T")[0] as string,
    previousSince: previousSince.toISOString().split("T")[0] as string,
  };
}

function aggregateDailyPerformanceRows(rows: readonly DailyPerformanceRow[]) {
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

function normalizeDailyAggregateRows(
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

function isPostgresOutOfMemoryError(error: unknown): boolean {
  if (!error) return false;
  const anyError = error as {
    code?: string;
    message?: string;
  };
  return (
    anyError.code === "53200" ||
    typeof anyError.message === "string" &&
      anyError.message.includes("Out of memory")
  );
}

function addIsoDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function splitDateRangeIntoChunks(
  startDate: string,
  endDate: string,
  chunkDays: number,
): Array<{ start: string; end: string }> {
  if (!startDate || !endDate) return [{ start: startDate, end: endDate }];
  if (chunkDays <= 0) return [{ start: startDate, end: endDate }];

  const ranges: Array<{ start: string; end: string }> = [];
  let currentStart = startDate;
  while (currentStart <= endDate) {
    const candidateEnd = addIsoDays(currentStart, chunkDays - 1);
    const rangeEnd = candidateEnd <= endDate ? candidateEnd : endDate;
    ranges.push({ start: currentStart, end: rangeEnd });
    if (rangeEnd === endDate) break;
    currentStart = addIsoDays(rangeEnd, 1);
  }
  return ranges;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user!.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) throw createError({ statusCode: 404 });
  const project = projectRows[0];

  // Get property IDs for this project to prevent IDOR
  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project!.id))
    .execute();

  const propertyIds = propertyRows.map((p: { id: number }) => p.id);

  if (propertyIds.length === 0) {
    return {
      projectCuid: cuid,
      startDate: filters.startDate,
      endDate: filters.endDate,
      compare: filters.compare,
      totalClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      clicksDeltaPercent: null,
      impressionsDeltaPercent: null,
      ctrDeltaPoints: null,
      positionDelta: null,
      keywordsTop1Total: 0,
      keywordsTop1Delta: 0,
      keywordsTop3Total: 0,
      keywordsTop3Delta: 0,
      keywordsTop10Total: 0,
      keywordsTop10Delta: 0,
      pagesTop10Total: 0,
      pagesTop10Delta: 0,
      newKeywordsTotal: 0,
      newKeywordsDelta: 0,
      newPagesTotal: 0,
      newPagesDelta: 0,
      trend: [],
      topQueries: [],
      topPages: [],
    };
  }

  const keywordQueryRows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, project!.id))
    .execute();
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );

  const since = filters.startDate;
  const endDate = filters.endDate;
  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);

  const runDailyAggregateQuery = async (
    startDate: string,
    endDate: string,
  ): Promise<RawDailyPerformanceAggregateRow[]> => {
    const dateExpr = sql<string>`${gscDaily.date}`.as("date");
    const dateCountryExpr = sql<string>`${gscDailyCountry.date}`.as("date");

    if (filters.country === "all") {
      return (await db
        .select({
          date: dateExpr,
          clicks: sql`COALESCE(SUM(${gscDaily.clicks}), 0)`,
          impressions: sql`COALESCE(SUM(${gscDaily.impressions}), 0)`,
          positionSum: sql`COALESCE(SUM(${gscDaily.position}), 0)`,
          positionCount: sql`COUNT(*)`,
        })
        .from(gscDaily)
        .where(
          and(
            inArray(gscDaily.projectGscPropertyId, propertyIds),
            gte(gscDaily.date, startDate),
            lte(gscDaily.date, endDate),
          ),
        )
        .groupBy(sql`date`)
        .orderBy(sql`date`)
        .execute()) as RawDailyPerformanceAggregateRow[];
    }

    return (await db
      .select({
        date: dateCountryExpr,
        clicks: sql`COALESCE(SUM(${gscDailyCountry.clicks}), 0)`,
        impressions: sql`COALESCE(SUM(${gscDailyCountry.impressions}), 0)`,
        positionSum: sql`COALESCE(SUM(${gscDailyCountry.position}), 0)`,
        positionCount: sql`COUNT(*)`,
      })
      .from(gscDailyCountry)
      .where(
        and(
          inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
          gte(gscDailyCountry.date, startDate),
          lte(gscDailyCountry.date, endDate),
          eq(gscDailyCountry.country, filters.country),
        ),
      )
      .groupBy(sql`date`)
      .orderBy(sql`date`)
      .execute()) as RawDailyPerformanceAggregateRow[];
  };

  const fetchDailyAggregateRows = async (startDate: string, endDate: string) => {
    try {
      return await runDailyAggregateQuery(startDate, endDate);
    } catch (error) {
      if (!isPostgresOutOfMemoryError(error)) {
        throw error;
      }

      const chunks = splitDateRangeIntoChunks(
        startDate,
        endDate,
        DAILY_METRIC_QUERY_CHUNK_DAYS,
      );
      const rows: RawDailyPerformanceAggregateRow[] = [];
      for (const range of chunks) {
        const chunkRows = await runDailyAggregateQuery(range.start, range.end);
        rows.push(...chunkRows);
      }
      return rows;
    }
  };

  const currentDailyRows = await fetchDailyAggregateRows(since, endDate);
  const previousDailyRows = await fetchDailyAggregateRows(
    comparisonRange.startDate,
    comparisonRange.endDate,
  );
  const dailyRows = normalizeDailyAggregateRows(currentDailyRows);
  const previousDailyRowsAggregated =
    normalizeDailyAggregateRows(previousDailyRows);

  const currentTotals = aggregateDailyPerformanceRows(dailyRows);
  const previousTotals =
    aggregateDailyPerformanceRows(previousDailyRowsAggregated);
  const kpiDeltas = calculateProjectPerformanceKpiDeltas(
    currentTotals,
    previousTotals,
  );
  const { totalClicks, totalImpressions, avgCtr, avgPosition } = currentTotals;

  const trendMap = new Map<string, AggregatedTrendPoint>();
  dailyRows.forEach((row) => {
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

  const trend = Array.from(trendMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(
      (point): TrendPoint => ({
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
      }),
    );
  const { recentSince, previousSince } = calculateTrendWindows();

  // Per-day ranking-visibility counts (distinct entities whose that-day's
  // position falls inside the bucket). COUNT(DISTINCT ...) dedupes an entity
  // that appears under multiple GSC properties on the same day.
  const rankingKeywordDailyRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql`${gscDailyQuery.date}`,
            top1: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 1)`,
            top3: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 3)`,
            top10: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 10)`,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, since),
              lte(gscDailyQuery.date, endDate),
            ),
          )
          .groupBy(sql`${gscDailyQuery.date}`)
          .execute()
      : await db
          .select({
            date: sql`${gscDailyQueryCountry.date}`,
            top1: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 1)`,
            top3: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 3)`,
            top10: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 10)`,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, since),
              lte(gscDailyQueryCountry.date, endDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.date}`)
          .execute()
  ) as RankingKeywordCountRow[];

  const rankingPageDailyRows = (
    filters.country === "all"
      ? await db
          .select({
            date: sql`${gscDailyPage.date}`,
            top10: sql`COUNT(DISTINCT ${gscDailyPage.pageUrl}) FILTER (WHERE ${gscDailyPage.position} <= 10)`,
          })
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, since),
              lte(gscDailyPage.date, endDate),
            ),
          )
          .groupBy(sql`${gscDailyPage.date}`)
          .execute()
      : await db
          .select({
            date: sql`${gscDailyPageCountry.date}`,
            top10: sql`COUNT(DISTINCT ${gscDailyPageCountry.pageUrl}) FILTER (WHERE ${gscDailyPageCountry.position} <= 10)`,
          })
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, since),
              lte(gscDailyPageCountry.date, endDate),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.date}`)
          .execute()
  ) as RankingPageCountRow[];

  // New keywords are discovered project-wide (no country dimension on
  // first-seen), so this series is independent of the country filter.
  const newKeywordDailyRows = (await db
    .select({
      date: sql`${keywordQueries.firstSeenDate}`,
      count: sql`COUNT(*)`,
    })
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, project!.id),
        ne(keywordQueries.normalizedQuery, UNASSIGNED_KEYWORD_NORMALIZED_QUERY),
        gte(keywordQueries.firstSeenDate, since),
        lte(keywordQueries.firstSeenDate, endDate),
      ),
    )
    .groupBy(sql`${keywordQueries.firstSeenDate}`)
    .execute()) as NewKeywordCountRow[];

  // New pages are discovered project-wide as well (page first-seen has no
  // country dimension), so this series is independent of the country filter.
  const newPageDailyRows = (await db
    .select({
      date: sql`${projectPages.firstSeenDate}`,
      count: sql`COUNT(*)`,
    })
    .from(projectPages)
    .where(
      and(
        eq(projectPages.projectId, project!.id),
        gte(projectPages.firstSeenDate, since),
        lte(projectPages.firstSeenDate, endDate),
      ),
    )
    .groupBy(sql`${projectPages.firstSeenDate}`)
    .execute()) as NewPageCountRow[];

  // Period "reach": distinct entities that hit the bucket on at least one day.
  const keywordReach = async (start: string, end: string) => {
    const rankingKeywordReachRows =
      filters.country === "all"
        ? db
            .select({
              query: sql`${gscDailyQuery.query}`.as("query"),
              bestPosition: sql`MIN(${gscDailyQuery.position})`.as(
                "best_position",
              ),
            })
            .from(gscDailyQuery)
            .where(
              and(
                inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
                gte(gscDailyQuery.date, start),
                lte(gscDailyQuery.date, end),
                lte(gscDailyQuery.position, 10),
              ),
            )
            .groupBy(sql`${gscDailyQuery.query}`)
            .as("ranking_keyword_reach_rows")
        : db
            .select({
              query: sql`${gscDailyQueryCountry.query}`.as("query"),
              bestPosition: sql`MIN(${gscDailyQueryCountry.position})`.as(
                "best_position",
              ),
            })
            .from(gscDailyQueryCountry)
            .where(
              and(
                inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
                gte(gscDailyQueryCountry.date, start),
                lte(gscDailyQueryCountry.date, end),
                eq(gscDailyQueryCountry.country, filters.country),
                lte(gscDailyQueryCountry.position, 10),
              ),
            )
            .groupBy(sql`${gscDailyQueryCountry.query}`)
            .as("ranking_keyword_reach_rows");

    const [row] = await db
      .select({
        top1: sql`COUNT(*) FILTER (WHERE ${rankingKeywordReachRows.bestPosition} <= 1)`,
        top3: sql`COUNT(*) FILTER (WHERE ${rankingKeywordReachRows.bestPosition} <= 3)`,
        top10: sql`COUNT(*) FILTER (WHERE ${rankingKeywordReachRows.bestPosition} <= 10)`,
      })
      .from(rankingKeywordReachRows)
      .execute();

    return row;
  };

  const pageReach = async (start: string, end: string) => {
    const rankingPageReachRows =
      filters.country === "all"
        ? db
            .select({
              pageUrl: sql`${gscDailyPage.pageUrl}`.as("page_url"),
              bestPosition: sql`MIN(${gscDailyPage.position})`.as(
                "best_position",
              ),
            })
            .from(gscDailyPage)
            .where(
              and(
                inArray(gscDailyPage.projectGscPropertyId, propertyIds),
                gte(gscDailyPage.date, start),
                lte(gscDailyPage.date, end),
                lte(gscDailyPage.position, 10),
              ),
            )
            .groupBy(sql`${gscDailyPage.pageUrl}`)
            .as("ranking_page_reach_rows")
        : db
            .select({
              pageUrl: sql`${gscDailyPageCountry.pageUrl}`.as("page_url"),
              bestPosition: sql`MIN(${gscDailyPageCountry.position})`.as(
                "best_position",
              ),
            })
            .from(gscDailyPageCountry)
            .where(
              and(
                inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
                gte(gscDailyPageCountry.date, start),
                lte(gscDailyPageCountry.date, end),
                eq(gscDailyPageCountry.country, filters.country),
                lte(gscDailyPageCountry.position, 10),
              ),
            )
            .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
            .as("ranking_page_reach_rows");

    const [row] = await db
      .select({
        top10: sql`COUNT(*) FILTER (WHERE ${rankingPageReachRows.bestPosition} <= 10)`,
      })
      .from(rankingPageReachRows)
      .execute();

    return row;
  };

  const newKeywordReach = async (start: string, end: string) => {
    const [row] = await db
      .select({ count: sql`COUNT(*)` })
      .from(keywordQueries)
      .where(
        and(
          eq(keywordQueries.projectId, project!.id),
          ne(
            keywordQueries.normalizedQuery,
            UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
          ),
          gte(keywordQueries.firstSeenDate, start),
          lte(keywordQueries.firstSeenDate, end),
        ),
      )
      .execute();
    return row;
  };

  const newPageReach = async (start: string, end: string) => {
    const [row] = await db
      .select({ count: sql`COUNT(*)` })
      .from(projectPages)
      .where(
        and(
          eq(projectPages.projectId, project!.id),
          gte(projectPages.firstSeenDate, start),
          lte(projectPages.firstSeenDate, end),
        ),
      )
      .execute();
    return row;
  };

  // These aggregations scan many TimescaleDB chunks over wide date windows.
  // Firing all eight at once exhausts Postgres backend memory ("could not open
  // file: Out of memory") on constrained instances, so cap the in-flight count.
  const reachTasks: Array<() => Promise<unknown>> = [
    () => keywordReach(since, endDate),
    () => keywordReach(comparisonRange.startDate, comparisonRange.endDate),
    () => pageReach(since, endDate),
    () => pageReach(comparisonRange.startDate, comparisonRange.endDate),
    () => newKeywordReach(since, endDate),
    () => newKeywordReach(comparisonRange.startDate, comparisonRange.endDate),
    () => newPageReach(since, endDate),
    () => newPageReach(comparisonRange.startDate, comparisonRange.endDate),
  ];

  const [
    currentKeywordReach,
    previousKeywordReach,
    currentPageReach,
    previousPageReach,
    currentNewKeywordReach,
    previousNewKeywordReach,
    currentNewPageReach,
    previousNewPageReach,
  ] = (await mapWithConcurrency(reachTasks, REACH_QUERY_CONCURRENCY, (task) =>
    task(),
  )) as [
    Awaited<ReturnType<typeof keywordReach>>,
    Awaited<ReturnType<typeof keywordReach>>,
    Awaited<ReturnType<typeof pageReach>>,
    Awaited<ReturnType<typeof pageReach>>,
    Awaited<ReturnType<typeof newKeywordReach>>,
    Awaited<ReturnType<typeof newKeywordReach>>,
    Awaited<ReturnType<typeof newPageReach>>,
    Awaited<ReturnType<typeof newPageReach>>,
  ];

  const currentRankingTotals: RankingPeriodTotals = {
    keywordsTop1: currentKeywordReach?.top1,
    keywordsTop3: currentKeywordReach?.top3,
    keywordsTop10: currentKeywordReach?.top10,
    pagesTop10: currentPageReach?.top10,
    newKeywords: currentNewKeywordReach?.count,
    newPages: currentNewPageReach?.count,
  };
  const previousRankingTotals: RankingPeriodTotals = {
    keywordsTop1: previousKeywordReach?.top1,
    keywordsTop3: previousKeywordReach?.top3,
    keywordsTop10: previousKeywordReach?.top10,
    pagesTop10: previousPageReach?.top10,
    newKeywords: previousNewKeywordReach?.count,
    newPages: previousNewPageReach?.count,
  };
  const rankingSummary = rankingPeriodReach(
    currentRankingTotals,
    previousRankingTotals,
  );

  const rankingTrend = mergeRankingTrendCounts(trend, {
    keywords: rankingKeywordDailyRows,
    pages: rankingPageDailyRows,
    newKeywords: newKeywordDailyRows,
    newPages: newPageDailyRows,
  });

  const queryTotals = (
    filters.country === "all"
      ? await db
          .select({ clicks: sql`COALESCE(SUM(${gscDailyQuery.clicks}), 0)` })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, since),
              lte(gscDailyQuery.date, endDate),
            ),
          )
          .execute()
      : await db
          .select({
            clicks: sql`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, since),
              lte(gscDailyQueryCountry.date, endDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .execute()
  )[0];
  const queryClicks = toNumber(queryTotals?.clicks);
  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;
  const [unassignedRow] = (await db
    .select({
      clicks: sql`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, since),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, unassignedCountry),
      ),
    )
    .execute()) as AggregatedUnassignedKeywordRow[];
  const unassignedClicks = toNumber(unassignedRow?.clicks);
  const unassignedImpressions = toNumber(unassignedRow?.impressions);

  const topQueries = (
    filters.country === "all"
      ? await db
          .select({
            query: sql`${gscDailyQuery.query}`,
            clicks: sql`SUM(${gscDailyQuery.clicks})`,
            impressions: sql`SUM(${gscDailyQuery.impressions})`,
            position: sql`
              SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
            `,
            recentWeightedPositionTotal: sql`
              SUM(
                CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
                THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            recentWeightTotal: sql`
              SUM(
                CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
                THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightedPositionTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyQuery.date} >= ${previousSince}
                   AND ${gscDailyQuery.date} < ${recentSince}
                THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyQuery.date} >= ${previousSince}
                   AND ${gscDailyQuery.date} < ${recentSince}
                THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
                ELSE 0 END
              )`,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, since),
              lte(gscDailyQuery.date, endDate),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
          .limit(10)
          .execute()
      : await db
          .select({
            query: sql`${gscDailyQueryCountry.query}`,
            clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
            impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
            position: sql`
              SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
            `,
            recentWeightedPositionTotal: sql`
              SUM(
                CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
                THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            recentWeightTotal: sql`
              SUM(
                CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
                THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightedPositionTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
                   AND ${gscDailyQueryCountry.date} < ${recentSince}
                THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
                   AND ${gscDailyQueryCountry.date} < ${recentSince}
                THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, since),
              lte(gscDailyQueryCountry.date, endDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
          .limit(10)
          .execute()
  ) as TopQuery[];

  const topPages = (
    filters.country === "all"
      ? await db
          .select({
            pageId: sql`MAX(${gscDailyPage.pageId})`,
            pageUrl: sql`${gscDailyPage.pageUrl}`,
            clicks: sql`SUM(${gscDailyPage.clicks})`,
            impressions: sql`SUM(${gscDailyPage.impressions})`,
            position: sql`
              SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)
            `,
            recentWeightedPositionTotal: sql`
              SUM(
                CASE WHEN ${gscDailyPage.date} >= ${recentSince}
                THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            recentWeightTotal: sql`
              SUM(
                CASE WHEN ${gscDailyPage.date} >= ${recentSince}
                THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightedPositionTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyPage.date} >= ${previousSince}
                   AND ${gscDailyPage.date} < ${recentSince}
                THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyPage.date} >= ${previousSince}
                   AND ${gscDailyPage.date} < ${recentSince}
                THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END
                ELSE 0 END
              )`,
          })
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, since),
              lte(gscDailyPage.date, endDate),
            ),
          )
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
          .limit(10)
          .execute()
      : await db
          .select({
            pageId: sql`MAX(${gscDailyPageCountry.pageId})`,
            pageUrl: sql`${gscDailyPageCountry.pageUrl}`,
            clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
            impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
            position: sql`
              SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)
            `,
            recentWeightedPositionTotal: sql`
              SUM(
                CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince}
                THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            recentWeightTotal: sql`
              SUM(
                CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince}
                THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightedPositionTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyPageCountry.date} >= ${previousSince}
                   AND ${gscDailyPageCountry.date} < ${recentSince}
                THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
            previousWeightTotal: sql`
              SUM(
                CASE
                  WHEN ${gscDailyPageCountry.date} >= ${previousSince}
                   AND ${gscDailyPageCountry.date} < ${recentSince}
                THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END
                ELSE 0 END
              )`,
          })
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, since),
              lte(gscDailyPageCountry.date, endDate),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
          .limit(10)
          .execute()
  ) as TopPage[];

  const pageIdentityRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project!.id))
    .execute();
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
      title: page.title,
      canonicalUrl: page.canonicalUrl,
    }),
  );

  const mappedTopQueries = topQueries.map((q: TopQuery) => {
    const keywordQuery = keywordQueryByNormalizedQuery.get(
      normalizeProjectKeywordQuery(q.query),
    );

    const id = keywordQuery?.cuid ?? q.query;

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
    };
  });
  const unassignedKeywordQuery = keywordQueryByNormalizedQuery.get(
    UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  );
  const mappedUnassignedQuery =
    unassignedClicks > 0 || unassignedImpressions > 0
      ? [
          {
            id: unassignedKeywordQuery?.cuid ?? UNASSIGNED_KEYWORD_QUERY,
            query: UNASSIGNED_KEYWORD_QUERY,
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
            isSynthetic: true,
          },
        ]
      : [];

  return {
    projectCuid: cuid,
    startDate: filters.startDate,
    endDate: filters.endDate,
    compare: filters.compare,
    totalClicks,
    queryClicks,
    anonymizedQueryClicks: unassignedClicks,
    totalImpressions,
    avgCtr: Math.round(avgCtr * 10000) / 10000,
    avgPosition: Math.round(avgPosition * 100) / 100,
    ...kpiDeltas,
    ...rankingSummary,
    trend: rankingTrend,
    topQueries: [...mappedTopQueries, ...mappedUnassignedQuery]
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 10),
    topPages: aggregateProjectPagePerformanceRows(
      topPages.map((p) => ({
        pageId: toNullableNumber(p.pageId),
        pageUrl: p.pageUrl,
        clicks: toNumber(p.clicks),
        impressions: toNumber(p.impressions),
        position: toNullableNumber(p.position),
        recentWeightedPositionTotal: p.recentWeightedPositionTotal,
        recentWeightTotal: p.recentWeightTotal,
        previousWeightedPositionTotal: p.previousWeightedPositionTotal,
        previousWeightTotal: p.previousWeightTotal,
      })),
      pageIdentities,
    ).slice(0, 10),
  };
});
