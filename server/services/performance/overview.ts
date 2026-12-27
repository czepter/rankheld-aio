import type { Actor } from "#server/services/context";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import type { KeywordQueryRow } from "#server/repositories/keyword-query.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import type { PageRow } from "#server/repositories/page.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import { fetchReachTotals } from "#server/services/performance/overview-reach";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  aggregateDailyPerformanceRows,
  buildTopQueries,
  buildTrend,
  calculateTrendWindows,
  normalizeDailyAggregateRows,
  toNullableNumber,
  toNumber,
  type TopPage,
  type TopQuery,
} from "#server/services/performance/overview-helpers";
import {
  calculateProjectPerformanceKpiDeltas,
  type ProjectPerformanceKpiTotals,
} from "#server/utils/project-performance-kpi-deltas";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPagePerformanceRows,
  summarizeUnattributedProjectPageRows,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import {
  mergeRankingTrendCounts,
  rankingPeriodReach,
  type NewKeywordCountRow,
  type NewPageCountRow,
  type RankingKeywordCountRow,
  type RankingPageCountRow,
} from "#server/utils/project-performance-ranking-counts";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

export type ProjectOverview = Record<string, unknown>;

export type ShapedTopQuery = ReturnType<typeof buildTopQueries>[number];

export type ProjectOverviewContext = {
  propertyIds: number[];
  pageIdentityRows: PageRow[] | null;
  keywordQueryRows: KeywordQueryRow[];
  lookedUpNormalizedQueries: string[];
};

/**
 * Slim top-10 GSC query reader for callers (such as `getProjectMovers`) that
 * only need `topQueries` without paying for the full overview's daily trend,
 * ranking reach, and top-pages scans. Still reads `unassigned_keyword_daily`
 * because `buildTopQueries` sorts real + synthetic rows by clicks and slices
 * to 10, so high unassigned clicks can displace the 10th real query.
 */
export async function getProjectTopQueries(
  projectId: number,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<ShapedTopQuery[]> {
  const propertyRows = await gscPropertyRepo.findByProjectIds([projectId]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    return [];
  }

  const since = filters.startDate;
  const endDate = filters.endDate;
  const { recentSince, previousSince } = calculateTrendWindows(now);
  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;

  const [unassignedRow, topQueries] = await Promise.all([
    unassignedKeywordDailyRepo.sumByDateRange(
      propertyIds,
      since,
      endDate,
      unassignedCountry,
    ),
    gscDailyQueryRepo.topQueriesByDateRange(
      propertyIds,
      since,
      endDate,
      filters.country,
      recentSince,
      previousSince,
    ) as Promise<TopQuery[]>,
  ]);

  const unassignedClicks = toNumber(unassignedRow?.clicks);
  const unassignedImpressions = toNumber(unassignedRow?.impressions);

  if (
    topQueries.length === 0 &&
    unassignedClicks === 0 &&
    unassignedImpressions === 0
  ) {
    return [];
  }

  const keywordQueryRows = await keywordQueryRepo.listByNormalizedQueries(
    projectId,
    [
      ...topQueries.map((q) => normalizeProjectKeywordQuery(q.query)),
      UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    ],
  );
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );

  return buildTopQueries(
    topQueries,
    keywordQueryByNormalizedQuery,
    UNASSIGNED_KEYWORD_QUERY,
    UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    unassignedClicks,
    unassignedImpressions,
    normalizeProjectKeywordQuery,
  );
}

/**
 * Domain-level project overview (KPIs, trend, ranking summary, top
 * queries/pages) for a user, ready for an adapter to serialize into whatever
 * wire shape its transport needs. Moved from
 * server/api/projects/[cuid]/overview.get.ts (Task 4 of the sub-project 2
 * plan) with database calls routed through repositories; the aggregation
 * logic itself is unchanged — including its known bugs, which the endpoint's
 * characterization snapshot deliberately freezes.
 *
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectOverview(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
  /** Gets the unrounded totals the deltas are computed from. */
  onTotals?: (
    current: ProjectPerformanceKpiTotals,
    previous: ProjectPerformanceKpiTotals,
  ) => void,
  /** Gets already-loaded lookup context so callers avoid duplicate scans. */
  onContext?: (context: ProjectOverviewContext) => void,
): Promise<ProjectOverview> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  // Get property IDs for this project to prevent IDOR
  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    onContext?.({
      propertyIds: [],
      pageIdentityRows: null,
      keywordQueryRows: [],
      lookedUpNormalizedQueries: [],
    });
    return {
      projectCuid,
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
      keywordsTotal: 0,
      keywordsDelta: 0,
      pagesTotal: 0,
      pagesDelta: 0,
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

  const since = filters.startDate;
  const endDate = filters.endDate;
  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);

  const currentDailyRows = await gscDailyRepo.dailyAggregateByDateRangeChunked(
    propertyIds,
    since,
    endDate,
    filters.country,
  );
  const previousDailyRows = await gscDailyRepo.dailyAggregateByDateRangeChunked(
    propertyIds,
    comparisonRange.startDate,
    comparisonRange.endDate,
    filters.country,
  );
  const dailyRows = normalizeDailyAggregateRows(currentDailyRows);
  const previousDailyRowsAggregated =
    normalizeDailyAggregateRows(previousDailyRows);

  const currentTotals = aggregateDailyPerformanceRows(dailyRows);
  const previousTotals = aggregateDailyPerformanceRows(
    previousDailyRowsAggregated,
  );
  const kpiDeltas = calculateProjectPerformanceKpiDeltas(
    currentTotals,
    previousTotals,
  );
  onTotals?.(currentTotals, previousTotals);
  const { totalClicks, totalImpressions, avgCtr, avgPosition } = currentTotals;

  const trend = buildTrend(dailyRows);
  const { recentSince, previousSince } = calculateTrendWindows(now);

  // Per-day ranking-visibility counts (distinct entities whose that-day's
  // position falls inside the bucket). COUNT(DISTINCT ...) dedupes an entity
  // that appears under multiple GSC properties on the same day.
  const rankingKeywordDailyRows =
    (await gscDailyQueryRepo.rankingKeywordDailyCounts(
      propertyIds,
      since,
      endDate,
      filters.country,
    )) as RankingKeywordCountRow[];

  const rankingPageDailyRows = (await gscDailyPageRepo.rankingPageDailyCounts(
    propertyIds,
    since,
    endDate,
    filters.country,
  )) as RankingPageCountRow[];

  // New keywords are discovered project-wide (no country dimension on
  // first-seen), so this series is independent of the country filter.
  const newKeywordDailyRows = (await keywordQueryRepo.firstSeenDailyCounts(
    project.id,
    since,
    endDate,
  )) as NewKeywordCountRow[];

  // New pages are discovered project-wide as well (page first-seen has no
  // country dimension), so this series is independent of the country filter.
  const newPageDailyRows = (await pageRepo.firstSeenDailyCounts(
    project.id,
    since,
    endDate,
  )) as NewPageCountRow[];

  // These aggregations scan many TimescaleDB chunks over wide date windows.
  // Firing all eight at once exhausts Postgres backend memory ("could not
  // open file: Out of memory") on constrained instances, so cap the
  // in-flight count (see overview-reach.ts's REACH_QUERY_CONCURRENCY).
  const { currentRankingTotals, previousRankingTotals } =
    await fetchReachTotals(
      propertyIds,
      project.id,
      filters.country,
      { startDate: since, endDate },
      comparisonRange,
    );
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

  const queryTotals = await gscDailyQueryRepo.queryClicksTotal(
    propertyIds,
    since,
    endDate,
    filters.country,
  );
  const queryClicks = toNumber(queryTotals?.clicks);
  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;
  // No cast: the repository's row type is `{clicks: number; impressions:
  // number}` since spec 6.3 finding 4. It used to be cast to
  // `AggregatedUnassignedKeywordRow`, whose fields were `unknown` — which is
  // what made the `toNumber` calls below load-bearing rather than defensive.
  // They stay only because the row itself can be `undefined`.
  const unassignedRow = await unassignedKeywordDailyRepo.sumByDateRange(
    propertyIds,
    since,
    endDate,
    unassignedCountry,
  );
  const unassignedClicks = toNumber(unassignedRow?.clicks);
  const unassignedImpressions = toNumber(unassignedRow?.impressions);

  const topQueries = (await gscDailyQueryRepo.topQueriesByDateRange(
    propertyIds,
    since,
    endDate,
    filters.country,
    recentSince,
    previousSince,
  )) as TopQuery[];

  const lookedUpNormalizedQueries = [
    ...topQueries.map((q) => normalizeProjectKeywordQuery(q.query)),
    UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  ];
  const keywordQueryRows = await keywordQueryRepo.listByNormalizedQueries(
    project.id,
    lookedUpNormalizedQueries,
  );
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );

  // Pre-aggregation cap of 50 (before canonical merging and `.slice(0, 10)`)
  // keeps unattributed rows or canonical URL variants from starving the
  // top-pages list shown on the Search Console overview.
  const topPages = (await gscDailyPageRepo.aggregatedPagesByDateRange(
    propertyIds,
    since,
    endDate,
    filters.country,
    recentSince,
    previousSince,
    50,
  )) as TopPage[];

  const pageIdentityRows = await pageRepo.listByProjectId(project.id);
  onContext?.({
    propertyIds,
    pageIdentityRows,
    keywordQueryRows,
    lookedUpNormalizedQueries,
  });
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
      title: page.title,
      canonicalUrl: page.canonicalUrl,
    }),
  );

  const shapedTopQueries = buildTopQueries(
    topQueries,
    keywordQueryByNormalizedQuery,
    UNASSIGNED_KEYWORD_QUERY,
    UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    unassignedClicks,
    unassignedImpressions,
    normalizeProjectKeywordQuery,
  );

  const topPageRows = topPages.map((p) => ({
    pageId: toNullableNumber(p.pageId),
    pageUrl: p.pageUrl,
    clicks: toNumber(p.clicks),
    impressions: toNumber(p.impressions),
    position: toNullableNumber(p.position),
    recentWeightedPositionTotal: p.recentWeightedPositionTotal,
    recentWeightTotal: p.recentWeightTotal,
    previousWeightedPositionTotal: p.previousWeightedPositionTotal,
    previousWeightTotal: p.previousWeightTotal,
  }));

  return {
    projectCuid,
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
    topQueries: shapedTopQueries,
    topPages: aggregateProjectPagePerformanceRows(
      topPageRows,
      pageIdentities,
    ).slice(0, 10),
    // Spec 6.3 finding 2. `aggregateProjectPagePerformanceRows` drops every
    // row it cannot attribute to a page, so topPages' clicks can be lower than
    // the property's without anything saying so. This is the same admission
    // `anonymizedQueryClicks` above already makes for queries GSC withholds:
    // traffic that is real, is counted in `totalClicks`, and has nowhere to sit
    // in the per-row list. Note it is measured over the rows fed to topPages,
    // BEFORE the `.slice(0, 10)` — a page outside the top ten is not
    // unattributed, it is just not shown.
    unattributedPageClicks: summarizeUnattributedProjectPageRows(
      topPageRows,
      pageIdentities,
    ).clicks,
  };
}
