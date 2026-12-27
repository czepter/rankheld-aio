import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KeywordQueryRow } from "#server/repositories/keyword-query.repo";
import { getProjectOverview } from "#server/services/performance/overview";
import { getProjectPageDetail } from "#server/services/performance/page-detail";
import { getProjectQueries } from "#server/services/performance/queries-list";
import { getProjectQueryDetail } from "#server/services/performance/query-detail";
import { getProjectQueryInsights } from "#server/services/performance/query-insights";
import { getSearchPerformanceQueryInsights } from "#server/services/performance/search-performance-insights";
import { getSearchPerformanceOverview } from "#server/services/performance/search-performance-overview";
import { getSearchPerformanceQueries } from "#server/services/search-performance/queries";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

const PROJECT_ID = 77;
const PROJECT_CUID = "proj_perf_50k";
const USER_ID = "user_1";

const FILTERS: ProjectPerformanceRequestFilters = {
  startDate: "2026-04-01",
  endDate: "2026-04-28",
  country: "all",
  compare: "previous",
  brand: "all",
};

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  keywordListByProjectId: vi.fn(),
  keywordListByNormalizedQueries: vi.fn(),
  keywordFindByCuidOrNormalizedQueries: vi.fn(),
  keywordEarliestFirstSeenDate: vi.fn(),
  keywordCuidsByNormalizedQueries: vi.fn(),
  keywordFirstSeenDailyCounts: vi.fn(),
  keywordFirstSeenByNormalizedQueries: vi.fn(),
  gscDailyQueryAggregatedByDateRange: vi.fn(),
  gscDailyQueryAggregatedPagesByQueries: vi.fn(),
  gscDailyQueryDetailTrendRows: vi.fn(),
  gscDailyQueryDetailPageRows: vi.fn(),
  gscDailyQueryDetailHistoricalPageRows: vi.fn(),
  gscDailyQueryRankingDailyCounts: vi.fn(),
  gscDailyQueryClicksTotal: vi.fn(),
  gscDailyQueryTopQueriesByDateRange: vi.fn(),
  gscDailyQueryPageRowsByPages: vi.fn(),
  gscDailyPageRankingDailyCounts: vi.fn(),
  gscDailyPageAggregatedByDateRange: vi.fn(),
  gscDailyPageDetailTrendRows: vi.fn(),
  gscDailyAggregateChunked: vi.fn(),
  pageFindByProjectAndIdentifiers: vi.fn(),
  pageListByProjectId: vi.fn(),
  pageFirstSeenDailyCounts: vi.fn(),
  pageFindLatestSitemapMembership: vi.fn(),
  pageFindRecentStatusEvents: vi.fn(),
  unassignedDailySumWithSeenRange: vi.fn(),
  unassignedDailySumByDateRange: vi.fn(),
  unassignedDailyClicksTrend: vi.fn(),
  unassignedPageAggregatedByDateRange: vi.fn(),
  unassignedPageHistoricalByDateRange: vi.fn(),
  unassignedPageRowsByPages: vi.fn(),
  resolveBrandScope: vi.fn(),
  loadBrandSpec: vi.fn(),
  fetchReachTotals: vi.fn(),
  cwvListByProjectAndPageId: vi.fn(),
  getPageGoogleIndex: vi.fn(),
  getPageAnalytics: vi.fn(),
  listTrackedKeywordBasicPositions: vi.fn(),
  queryPositionBuckets: vi.fn(),
  queryPositionBucketsAndOpportunities: vi.fn(),
  queryCtrOpportunities: vi.fn(),
  queryCombinedInsightsBase: vi.fn(),
  chanceBucketSums: vi.fn(),
  queryTotalsForKeys: vi.fn(),
  chanceRowsBelowMean: vi.fn(),
  bingSiteIdFor: vi.fn(),
  bingSiteFindByProjectIdWithConnection: vi.fn(),
  bingTrafficCoverage: vi.fn(),
  loadBingWindow: vi.fn(),
  loadBingWeeks: vi.fn(),
  loadBingFirstSeen: vi.fn(),
  loadBingWeekly: vi.fn(),
  bingQueryWeeklyCoverage: vi.fn(),
  bingQueryWeeklyFirstSeenPeriods: vi.fn(),
  bingLoadContext: vi.fn(),
  bingLoadWeeks: vi.fn(),
  bingListQueriesIn: vi.fn(),
}));

vi.mock("#server/db", () => ({
  db: {},
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  listByProjectId: mocks.keywordListByProjectId,
  listByNormalizedQueries: mocks.keywordListByNormalizedQueries,
  findByCuidOrNormalizedQueries: mocks.keywordFindByCuidOrNormalizedQueries,
  earliestFirstSeenDate: mocks.keywordEarliestFirstSeenDate,
  cuidsByNormalizedQueries: mocks.keywordCuidsByNormalizedQueries,
  firstSeenDailyCounts: mocks.keywordFirstSeenDailyCounts,
  firstSeenByNormalizedQueries: mocks.keywordFirstSeenByNormalizedQueries,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  aggregatedQueriesByDateRange: mocks.gscDailyQueryAggregatedByDateRange,
  aggregatedQueryPagesByQueries: mocks.gscDailyQueryAggregatedPagesByQueries,
  queryDetailTrendRows: mocks.gscDailyQueryDetailTrendRows,
  queryDetailPageRows: mocks.gscDailyQueryDetailPageRows,
  queryDetailHistoricalPageRows: mocks.gscDailyQueryDetailHistoricalPageRows,
  rankingKeywordDailyCounts: mocks.gscDailyQueryRankingDailyCounts,
  queryClicksTotal: mocks.gscDailyQueryClicksTotal,
  topQueriesByDateRange: mocks.gscDailyQueryTopQueriesByDateRange,
  queryPageRowsByPages: mocks.gscDailyQueryPageRowsByPages,
  weeklyBestPositions: vi.fn().mockResolvedValue([]),
  queryTotalsForKeys: vi.fn().mockResolvedValue([]),
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  rankingPageDailyCounts: mocks.gscDailyPageRankingDailyCounts,
  aggregatedPagesByDateRange: mocks.gscDailyPageAggregatedByDateRange,
  pageDetailTrendRows: mocks.gscDailyPageDetailTrendRows,
  weeklyBestPagePositions: vi.fn().mockResolvedValue([]),
  pageTotalsForKeys: vi.fn().mockResolvedValue([]),
}));

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  dailyAggregateByDateRangeChunked: mocks.gscDailyAggregateChunked,
}));

vi.mock("#server/repositories/page.repo", () => ({
  findByProjectAndIdentifiers: mocks.pageFindByProjectAndIdentifiers,
  listByProjectId: mocks.pageListByProjectId,
  firstSeenDailyCounts: mocks.pageFirstSeenDailyCounts,
  findLatestSitemapMembership: mocks.pageFindLatestSitemapMembership,
  findRecentStatusEvents: mocks.pageFindRecentStatusEvents,
}));

vi.mock("#server/repositories/unassigned-keyword-daily.repo", () => ({
  sumWithSeenRangeByDateRange: mocks.unassignedDailySumWithSeenRange,
  sumByDateRange: mocks.unassignedDailySumByDateRange,
  dailyClicksTrendByDateRange: mocks.unassignedDailyClicksTrend,
}));

vi.mock("#server/repositories/unassigned-keyword-page-daily.repo", () => ({
  aggregatedByDateRange: mocks.unassignedPageAggregatedByDateRange,
  historicalByDateRange: mocks.unassignedPageHistoricalByDateRange,
  rowsByPages: mocks.unassignedPageRowsByPages,
}));

vi.mock("#server/services/gsc/brand", () => ({
  resolveBrandScope: mocks.resolveBrandScope,
  loadBrandSpec: mocks.loadBrandSpec,
}));

vi.mock("#server/services/performance/overview-reach", () => ({
  fetchReachTotals: mocks.fetchReachTotals,
}));

vi.mock("#server/repositories/cwv-run.repo", () => ({
  listByProjectAndPageIdOrderedByCapturedAtDesc:
    mocks.cwvListByProjectAndPageId,
}));

vi.mock("#server/services/performance/google-index", () => ({
  getPageGoogleIndex: mocks.getPageGoogleIndex,
}));

vi.mock("#server/services/analytics/read", () => ({
  getPageAnalytics: mocks.getPageAnalytics,
}));

vi.mock("#server/services/serp/list", () => ({
  listTrackedKeywordBasicPositions: mocks.listTrackedKeywordBasicPositions,
}));

vi.mock("#server/repositories/query-insights.repo", () => ({
  queryPositionBuckets: mocks.queryPositionBuckets,
  queryPositionBucketsAndOpportunities:
    mocks.queryPositionBucketsAndOpportunities,
  queryCtrOpportunities: mocks.queryCtrOpportunities,
  queryCombinedInsightsBase: mocks.queryCombinedInsightsBase,
  chanceBucketSums: mocks.chanceBucketSums,
  queryTotalsForKeys: mocks.queryTotalsForKeys,
  chanceRowsBelowMean: mocks.chanceRowsBelowMean,
}));

vi.mock(
  "#server/services/performance/search-performance-blocks",
  async (orig) => {
    const actual =
      await orig<
        typeof import("#server/services/performance/search-performance-blocks")
      >();
    return {
      ...actual,
      bingSiteIdFor: mocks.bingSiteIdFor,
    };
  },
);

vi.mock("#server/repositories/bing-site.repo", () => ({
  findByProjectIdWithConnection: mocks.bingSiteFindByProjectIdWithConnection,
}));

vi.mock("#server/repositories/bing-traffic-daily.repo", () => ({
  coverage: mocks.bingTrafficCoverage,
}));

vi.mock(
  "#server/services/performance/search-performance-bing",
  async (orig) => {
    const actual =
      await orig<
        typeof import("#server/services/performance/search-performance-bing")
      >();
    return {
      ...actual,
      loadBingWindow: mocks.loadBingWindow,
      loadBingWeeks: mocks.loadBingWeeks,
      loadBingFirstSeen: mocks.loadBingFirstSeen,
      loadBingWeekly: mocks.loadBingWeekly,
    };
  },
);

vi.mock("#server/repositories/bing-query-weekly.repo", () => ({
  coverage: mocks.bingQueryWeeklyCoverage,
  firstSeenPeriods: mocks.bingQueryWeeklyFirstSeenPeriods,
}));

vi.mock("#server/services/bing/read", async (orig) => {
  const actual = await orig<typeof import("#server/services/bing/read")>();
  return {
    ...actual,
    loadContext: mocks.bingLoadContext,
    loadWeeks: mocks.bingLoadWeeks,
    listQueriesIn: mocks.bingListQueriesIn,
  };
});

/**
 * In-memory 50,000-query project backing store simulating PostgreSQL index
 * lookups and tracking the exact row count returned per repository call.
 */
function buildLargeProjectStore(size = 50_000) {
  const byNormalized = new Map<string, KeywordQueryRow>();
  const byCuid = new Map<string, KeywordQueryRow>();

  const unassigned: KeywordQueryRow = {
    id: 0,
    cuid: "kq_unassigned",
    projectId: PROJECT_ID,
    query: UNASSIGNED_KEYWORD_QUERY,
    normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    firstSeenDate: "2026-04-02",
    lastSeenDate: "2026-04-28",
    targetPageId: null,
    targetPageUrl: null,
    createdAt: new Date("2026-04-02T00:00:00Z"),
    updatedAt: new Date("2026-04-28T00:00:00Z"),
  };
  byNormalized.set(unassigned.normalizedQuery, unassigned);
  byCuid.set(unassigned.cuid, unassigned);

  for (let i = 1; i < size; i++) {
    const query = `Query ${i}`;
    const normalizedQuery = `query ${i}`;
    const row: KeywordQueryRow = {
      id: i,
      cuid: `kq_${i}`,
      projectId: PROJECT_ID,
      query,
      normalizedQuery,
      // Top 500 queries are all first seen INSIDE the filter window; only
      // query #49,999 (deep outside top 500) was seen earlier in 2025.
      firstSeenDate: i === size - 1 ? "2025-01-15" : "2026-04-05",
      lastSeenDate: "2026-04-28",
      // Queries #1..#500 point at page 101; non-visible queries #501..#49,999
      // point at page 999 (which must never be requested by queries-list).
      targetPageId: i <= 500 ? 101 : 999,
      targetPageUrl: null,
      createdAt: new Date("2026-04-05T00:00:00Z"),
      updatedAt: new Date("2026-04-28T00:00:00Z"),
    };
    byNormalized.set(normalizedQuery, row);
    byCuid.set(row.cuid, row);
  }

  let rowsFetched = 0;

  const wireStoreMocks = () => {
    rowsFetched = 0;

    mocks.keywordListByProjectId.mockImplementation(async () => {
      throw new Error("listByProjectId must NOT be called by scoped endpoints");
    });

    mocks.keywordListByNormalizedQueries.mockImplementation(
      async (_projectId: number, keys: readonly string[]) => {
        const out: KeywordQueryRow[] = [];
        for (const key of new Set(keys)) {
          const row = byNormalized.get(key);
          if (row) out.push(row);
        }
        rowsFetched += out.length;
        return out;
      },
    );

    mocks.keywordFindByCuidOrNormalizedQueries.mockImplementation(
      async (
        _projectId: number,
        lookup: { cuid?: string; normalizedQueries?: readonly string[] },
      ) => {
        const seen = new Map<number, KeywordQueryRow>();
        if (lookup.cuid) {
          const hit = byCuid.get(lookup.cuid);
          if (hit) seen.set(hit.id, hit);
        }
        for (const key of new Set(lookup.normalizedQueries ?? [])) {
          const hit = byNormalized.get(key);
          if (hit) seen.set(hit.id, hit);
        }
        const out = [...seen.values()];
        rowsFetched += out.length;
        return out;
      },
    );

    mocks.keywordEarliestFirstSeenDate.mockImplementation(async () => {
      let earliest: string | null = null;
      for (const row of byNormalized.values()) {
        if (row.firstSeenDate && (!earliest || row.firstSeenDate < earliest)) {
          earliest = row.firstSeenDate;
        }
      }
      return earliest;
    });

    mocks.keywordCuidsByNormalizedQueries.mockImplementation(
      async (_projectId: number, keys: readonly string[]) => {
        const out = new Map<string, string>();
        for (const key of new Set(keys)) {
          const row = byNormalized.get(key);
          if (row) out.set(row.normalizedQuery, row.cuid);
        }
        rowsFetched += out.size;
        return out;
      },
    );

    mocks.keywordFirstSeenByNormalizedQueries.mockImplementation(
      async (_projectId: number, keys: readonly string[]) => {
        const out = new Map<string, string>();
        for (const key of new Set(keys)) {
          if (key === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) continue;
          const row = byNormalized.get(key);
          if (row?.firstSeenDate)
            out.set(row.normalizedQuery, row.firstSeenDate);
        }
        return out;
      },
    );
  };

  return {
    size,
    byNormalized,
    byCuid,
    unassigned,
    wireStoreMocks,
    getRowsFetched: () => rowsFetched,
  };
}

describe("scoped keyword_queries lookups across all 8 performance endpoints (50,000-query project)", () => {
  let store: ReturnType<typeof buildLargeProjectStore>;

  beforeEach(() => {
    vi.clearAllMocks();
    store = buildLargeProjectStore(50_000);
    store.wireStoreMocks();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: "https://example.com",
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);
    mocks.resolveBrandScope.mockResolvedValue(null);
    mocks.loadBrandSpec.mockResolvedValue({ spec: null });
    mocks.pageListByProjectId.mockResolvedValue([
      {
        id: 101,
        cuid: "page_101",
        url: "https://example.com/guide",
        title: "Guide",
        canonicalUrl: null,
        statusCode: 200,
        firstSeenDate: "2025-01-10",
        createdAt: new Date("2025-01-10T00:00:00Z"),
        metaRobots: null,
        robotsBlocked: false,
        finalStatusCode: 200,
        redirectCount: 0,
        xRobotsTag: null,
        lastStatusCheckAt: null,
      },
    ]);
    mocks.pageFindByProjectAndIdentifiers.mockResolvedValue([
      {
        id: 101,
        cuid: "page_101",
        url: "https://example.com/guide",
      },
    ]);
    mocks.pageFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.keywordFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.gscDailyAggregateChunked.mockResolvedValue([]);
    mocks.gscDailyQueryRankingDailyCounts.mockResolvedValue([]);
    mocks.gscDailyPageRankingDailyCounts.mockResolvedValue([]);
    mocks.gscDailyQueryClicksTotal.mockResolvedValue({ clicks: 100 });
    mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([]);
    mocks.fetchReachTotals.mockResolvedValue({
      currentRankingTotals: {
        keywordsTotal: 0,
        keywordsTop1Total: 0,
        keywordsTop3Total: 0,
        keywordsTop10Total: 0,
        pagesTotal: 0,
        pagesTop10Total: 0,
        newKeywordsTotal: 0,
        newPagesTotal: 0,
      },
      previousRankingTotals: {
        keywordsTotal: 0,
        keywordsTop1Total: 0,
        keywordsTop3Total: 0,
        keywordsTop10Total: 0,
        pagesTotal: 0,
        pagesTop10Total: 0,
        newKeywordsTotal: 0,
        newPagesTotal: 0,
      },
    });
  });

  it("queries-list.ts: preserves project-wide historyStart when oldest firstSeenDate is outside top 500, resolves unassigned row, and scopes targetPageIds", async () => {
    const visibleRows = Array.from({ length: 500 }, (_, i) => ({
      query: `Query ${i + 1}`,
      clicks: 1000 - i,
      impressions: 5000 - i,
      position: 3.5,
      recentPosition: 3.0,
      previousPosition: 4.0,
    }));
    mocks.gscDailyQueryAggregatedByDateRange.mockResolvedValue(visibleRows);
    mocks.gscDailyQueryAggregatedPagesByQueries.mockResolvedValue([]);
    mocks.unassignedDailySumWithSeenRange.mockResolvedValue({
      clicks: 9999,
      impressions: 20000,
      firstSeenDate: "2026-04-03",
      lastSeenDate: "2026-04-28",
    });

    const result = await getProjectQueries(USER_ID, PROJECT_CUID, FILTERS);
    const queries = result.queries as Array<{
      id: string;
      query: string;
      isNew?: boolean;
      isSynthetic?: boolean;
      firstSeenDate: string | null;
      targetPage: { id: string | null; url: string } | null;
    }>;

    // 1. Project-wide historyStart (2025-01-15 on query #49,999 outside top 500)
    //    must still set hasEarlierData=true so visible rows with firstSeenDate >= startDate get isNew=true.
    const realRow = queries.find((q) => q.query === "Query 1");
    expect(realRow).toBeDefined();
    expect(realRow?.id).toBe("kq_1");
    expect(realRow?.isNew).toBe(true);
    expect(realRow?.targetPage).toEqual({
      id: "page_101",
      url: "https://example.com/guide",
    });

    // 2. Unassigned synthetic row resolves its keyword_queries identity.
    const syntheticRow = queries.find((q) => q.isSynthetic);
    expect(syntheticRow).toMatchObject({
      id: "kq_unassigned",
      query: UNASSIGNED_KEYWORD_QUERY,
      firstSeenDate: "2026-04-02",
      lastSeenDate: "2026-04-28",
    });

    // 3. pageRepo.findByProjectAndIdentifiers receives ONLY visible targetPageIds (101),
    //    never non-visible targetPageIds (999) from the remaining 49,500 rows.
    expect(mocks.pageFindByProjectAndIdentifiers).toHaveBeenCalledWith(
      PROJECT_ID,
      [101],
      [],
    );

    // 4. Scoped fetch count: 501 rows (500 visible + unassigned) instead of 50,000.
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
    expect(mocks.keywordEarliestFirstSeenDate).toHaveBeenCalledWith(PROJECT_ID);
    expect(store.getRowsFetched()).toBe(501);
  });

  it("queries-list.ts: preserves inclusion of the unassigned row in project-wide historyStart", async () => {
    // Only the unassigned row predates filters.startDate; every real query is inside the window.
    store.byNormalized.get("query 49999")!.firstSeenDate = "2026-04-05";
    store.unassigned.firstSeenDate = "2025-02-01";

    mocks.gscDailyQueryAggregatedByDateRange.mockResolvedValue([
      {
        query: "Query 1",
        clicks: 50,
        impressions: 500,
        position: 5,
        recentPosition: 5,
        previousPosition: 5,
      },
    ]);
    mocks.gscDailyQueryAggregatedPagesByQueries.mockResolvedValue([]);
    mocks.unassignedDailySumWithSeenRange.mockResolvedValue(null);

    const result = await getProjectQueries(USER_ID, PROJECT_CUID, FILTERS);
    const [first] = result.queries as Array<{ isNew?: boolean }>;
    expect(first?.isNew).toBe(true);
    expect(store.getRowsFetched()).toBe(2);
  });

  it("query-detail.ts: preserves 3-step precedence (cuid > unassigned > normalizedQuery) while fetching 1-3 rows", async () => {
    mocks.gscDailyQueryDetailTrendRows.mockResolvedValue([]);
    mocks.gscDailyQueryDetailPageRows.mockResolvedValue([]);
    mocks.gscDailyQueryDetailHistoricalPageRows.mockResolvedValue([]);
    mocks.unassignedDailyClicksTrend.mockResolvedValue([]);
    mocks.unassignedPageAggregatedByDateRange.mockResolvedValue([]);
    mocks.unassignedPageHistoricalByDateRange.mockResolvedValue([]);

    // Step 1: lookup by cuid (fetches 1 row instead of 50,000)
    const byCuid = await getProjectQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "kq_42",
      FILTERS,
    );
    expect(byCuid.keywordQuery?.id).toBe("kq_42");
    expect(byCuid.query).toBe("Query 42");
    expect(store.getRowsFetched()).toBe(1);

    // Step 2: lookup unassigned by encoded display text "Nicht zugeordnet"
    store.wireStoreMocks();
    const byUnassignedText = await getProjectQueryDetail(
      USER_ID,
      PROJECT_CUID,
      encodeURIComponent(UNASSIGNED_KEYWORD_QUERY),
      FILTERS,
    );
    expect(byUnassignedText.keywordQuery?.id).toBe("kq_unassigned");
    expect(byUnassignedText.query).toBe(UNASSIGNED_KEYWORD_QUERY);
    expect(store.getRowsFetched()).toBe(1);

    // Step 2b: lookup unassigned by its cuid
    store.wireStoreMocks();
    const byUnassignedCuid = await getProjectQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "kq_unassigned",
      FILTERS,
    );
    expect(byUnassignedCuid.keywordQuery?.id).toBe("kq_unassigned");
    expect(byUnassignedCuid.query).toBe(UNASSIGNED_KEYWORD_QUERY);
    expect(store.getRowsFetched()).toBe(1);

    // Step 3: lookup by raw query text (case-insensitive normalization)
    store.wireStoreMocks();
    const byNormalized = await getProjectQueryDetail(
      USER_ID,
      PROJECT_CUID,
      encodeURIComponent("  QUERY   7  "),
      FILTERS,
    );
    expect(byNormalized.keywordQuery?.id).toBe("kq_7");
    expect(byNormalized.query).toBe("Query 7");
    expect(store.getRowsFetched()).toBe(1);
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
  });

  it("overview.ts: fetches <=11 rows (topQueries + unassigned) after topQueries instead of 50,000", async () => {
    const top10 = Array.from({ length: 10 }, (_, i) => ({
      query: `Query ${i + 1}`,
      clicks: 100 - i,
      impressions: 1000 - i,
      position: 4,
      recentWeightedPositionTotal: 40,
      recentWeightTotal: 10,
      previousWeightedPositionTotal: 50,
      previousWeightTotal: 10,
    }));
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue(top10);
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 500,
      impressions: 2000,
    });

    const overview = await getProjectOverview(USER_ID, PROJECT_CUID, FILTERS);
    const topQueries = overview.topQueries as Array<{
      id: string;
      query: string;
      isSynthetic?: boolean;
    }>;

    expect(topQueries[0]).toMatchObject({
      id: "kq_unassigned",
      query: UNASSIGNED_KEYWORD_QUERY,
      isSynthetic: true,
    });
    expect(topQueries[1]).toMatchObject({
      id: "kq_1",
      query: "Query 1",
    });
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
    expect(store.getRowsFetched()).toBe(11);
  });

  it("page-detail.ts: skips keyword_queries when no GSC properties exist and scopes to detail.queries otherwise", async () => {
    mocks.cwvListByProjectAndPageId.mockResolvedValue([]);
    mocks.listTrackedKeywordBasicPositions.mockResolvedValue([]);
    mocks.pageFindLatestSitemapMembership.mockResolvedValue(undefined);
    mocks.pageFindRecentStatusEvents.mockResolvedValue([]);
    mocks.getPageGoogleIndex.mockResolvedValue(null);
    mocks.getPageAnalytics.mockResolvedValue(null);

    // No properties -> zero keyword_queries lookups
    mocks.gscPropertyFindByProjectIds.mockResolvedValueOnce([]);
    await getProjectPageDetail(USER_ID, PROJECT_CUID, "page_101", FILTERS);
    expect(mocks.keywordListByNormalizedQueries).not.toHaveBeenCalled();
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();

    // With properties -> only queries present in detail.queries (including unassigned)
    mocks.gscDailyPageDetailTrendRows.mockResolvedValue([]);
    mocks.gscDailyQueryPageRowsByPages.mockResolvedValue([
      {
        date: "2026-04-10",
        query: "Query 1",
        clicks: 25,
        impressions: 100,
        position: 2,
      },
      {
        date: "2026-04-10",
        query: "Query 2",
        clicks: 15,
        impressions: 80,
        position: 3,
      },
    ]);
    mocks.unassignedPageRowsByPages.mockResolvedValue([
      {
        date: "2026-04-10",
        clicks: 40,
        impressions: 200,
        position: 0,
      },
    ]);

    const detail = await getProjectPageDetail(
      USER_ID,
      PROJECT_CUID,
      "page_101",
      FILTERS,
    );
    const queries = detail.queries as Array<{ id: string; query: string }>;
    expect(queries.map((q) => [q.query, q.id])).toEqual([
      [UNASSIGNED_KEYWORD_QUERY, "kq_unassigned"],
      ["Query 1", "kq_1"],
      ["Query 2", "kq_2"],
    ]);
    expect(store.getRowsFetched()).toBe(3);
  });

  it("query-insights.ts: uses cuidsByNormalizedQueries for <=25 opportunity rows", async () => {
    mocks.queryPositionBucketsAndOpportunities.mockResolvedValue({
      buckets: [
        { bucket: "top3", queries: 25, clicks: 100, impressions: 5000 },
      ],
      opportunities: Array.from({ length: 25 }, (_, i) => ({
        query: `Query ${i + 1}`,
        clicks: 2,
        impressions: 500,
        ctr: 0.004,
        position: 2.5,
        bucketCtr: 0.1,
      })),
    });

    const insights = await getProjectQueryInsights(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
    );
    expect(insights.opportunities).toHaveLength(25);
    expect(insights.opportunities[0]?.id).toBe("kq_1");
    expect(mocks.queryPositionBucketsAndOpportunities).toHaveBeenCalledTimes(1);
    expect(mocks.queryPositionBuckets).not.toHaveBeenCalled();
    expect(mocks.queryCtrOpportunities).not.toHaveBeenCalled();
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
    expect(mocks.keywordCuidsByNormalizedQueries).toHaveBeenCalledTimes(1);
    expect(store.getRowsFetched()).toBe(25);
  });

  it("search-performance-insights.ts: uses cuidsByNormalizedQueries for <=25 chance rows", async () => {
    mocks.bingSiteIdFor.mockResolvedValue(55);
    mocks.loadBingWindow.mockResolvedValue({
      bounds: { from: "2026-04-06", to: "2026-04-20" },
      traffic: [],
      weekly: null,
      queries: new Map([
        [
          "query 1",
          {
            key: "query 1",
            clicks: 1,
            impressions: 1000,
            impressionPosition: 2,
          },
        ],
        [
          "query 2",
          {
            key: "query 2",
            clicks: 300,
            impressions: 1000,
            impressionPosition: 2,
          },
        ],
      ]),
      pages: new Map(),
      pageUrls: new Map(),
      queryLookupKeys: [],
      pageLookupKeys: [],
    });

    const insights = await getSearchPerformanceQueryInsights(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "bing",
    );
    expect(insights.opportunities).toHaveLength(1);
    expect(insights.opportunities[0]?.id).toBe("kq_1");
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
    expect(mocks.keywordCuidsByNormalizedQueries).toHaveBeenCalledTimes(1);
    expect(store.getRowsFetched()).toBe(1);
  });

  it("search-performance-overview.ts: scopes keyword_queries lookup to top Google + Bing queries (<=20 rows)", async () => {
    mocks.bingSiteFindByProjectIdWithConnection.mockResolvedValue({
      site: { id: 55, status: "active" },
      connection: { status: "active", tokenExpiresAt: null },
    });
    mocks.bingTrafficCoverage.mockResolvedValue({
      firstDate: "2025-01-01",
      lastDate: "2026-04-28",
    });

    const bingQueries = new Map(
      Array.from({ length: 30 }, (_, i) => [
        `query ${i + 20}`,
        {
          key: `query ${i + 20}`,
          clicks: 200 - i,
          impressions: 1000,
          impressionPosition: 3,
        },
      ]),
    );
    mocks.loadBingWindow.mockResolvedValue({
      bounds: { from: "2026-04-06", to: "2026-04-20" },
      traffic: [{ date: "2026-04-10", clicks: 100, impressions: 1000 }],
      weekly: { clicks: 100, impressions: 1000, position: 3 },
      queries: bingQueries,
      pages: new Map(),
      pageUrls: new Map(),
      queryLookupKeys: [],
      pageLookupKeys: [],
    });
    mocks.loadBingWeeks.mockResolvedValue({
      from: "2026-04-06",
      to: "2026-04-20",
      anchors: [],
      droppedPartial: 0,
    });
    mocks.loadBingFirstSeen.mockResolvedValue({
      queries: new Map([["query 20", "2026-04-06"]]),
      pages: new Map(),
      queryCoverageFirst: "2025-01-01",
      pageCoverageFirst: "2025-01-01",
    });
    mocks.loadBingWeekly.mockResolvedValue({
      totals: new Map(),
      queryRows: [],
      pageRows: [],
    });

    const result = await getSearchPerformanceOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "bing",
    );

    expect(result.topQueries).toHaveLength(10);
    expect(result.topQueries[0]).toMatchObject({
      id: "kq_20",
      query: "query 20",
    });
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();
    // Only the top 10 Bing queries (<=20 combined with Google) were fetched, not 30 or 50,000.
    expect(store.getRowsFetched()).toBe(10);
  });

  it("search-performance/queries.ts: scopes lookup to Bing-only normalized queries and their target pages", async () => {
    mocks.bingLoadContext.mockResolvedValue({
      project: { id: PROJECT_ID, cuid: PROJECT_CUID },
      site: { id: 55 },
      reauthRequired: false,
    });
    mocks.bingLoadWeeks.mockResolvedValue({
      from: "2026-04-06",
      to: "2026-04-20",
      anchors: ["2026-04-06"],
      droppedPartial: 0,
    });
    mocks.bingListQueriesIn.mockResolvedValue([
      {
        query: "Query 1",
        clicks: 40,
        impressions: 200,
        impressionPosition: 2,
        firstPeriod: "2026-04-06",
        lastPeriod: "2026-04-20",
      },
      {
        query: "Query 2",
        clicks: 20,
        impressions: 150,
        impressionPosition: 4,
        firstPeriod: "2026-04-06",
        lastPeriod: "2026-04-20",
      },
      {
        query: "bing exclusive query",
        clicks: 10,
        impressions: 50,
        impressionPosition: 6,
        firstPeriod: "2026-04-06",
        lastPeriod: "2026-04-20",
      },
    ]);
    mocks.bingQueryWeeklyCoverage.mockResolvedValue({
      firstPeriod: "2025-01-01",
      lastPeriod: null,
    });
    mocks.bingQueryWeeklyFirstSeenPeriods.mockResolvedValue(new Map());

    // Google already returns Query 1, so only Query 2 & "bing exclusive query"
    // need keyword_queries lookups for describeBingOnly.
    mocks.gscDailyQueryAggregatedByDateRange.mockResolvedValue([
      {
        query: "Query 1",
        clicks: 100,
        impressions: 500,
        position: 2,
        recentPosition: 2,
        previousPosition: 2,
      },
    ]);
    mocks.gscDailyQueryAggregatedPagesByQueries.mockResolvedValue([]);
    mocks.unassignedDailySumWithSeenRange.mockResolvedValue(null);

    const result = await getSearchPerformanceQueries(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
    );
    const rows = result.queries as Array<{
      id: string;
      query: string;
      bingOnly?: boolean;
      targetPage: { id: string | null; url: string } | null;
    }>;

    expect(rows.find((r) => r.query === "Query 2")).toMatchObject({
      id: "kq_2",
      targetPage: { id: "page_101", url: "https://example.com/guide" },
    });
    expect(rows.find((r) => r.query === "bing exclusive query")).toMatchObject({
      id: "bing exclusive query",
      bingOnly: true,
    });
    expect(mocks.keywordListByProjectId).not.toHaveBeenCalled();

    // The second call to listByNormalizedQueries (from search-performance/queries.ts)
    // must only ask for Bing-only keys ["query 2", "bing exclusive query"], excluding "query 1".
    const spCall = mocks.keywordListByNormalizedQueries.mock.calls.at(-1);
    expect(spCall).toEqual([PROJECT_ID, ["query 2", "bing exclusive query"]]);
    // Total fetched across getProjectQueries (Query 1 + unassigned = 2) + Bing-only (Query 2 = 1) = 3 rows.
    expect(store.getRowsFetched()).toBe(3);
  });
});
