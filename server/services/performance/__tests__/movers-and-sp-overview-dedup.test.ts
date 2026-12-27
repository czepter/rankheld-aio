import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KeywordQueryRow } from "#server/repositories/keyword-query.repo";
import type { PageRow } from "#server/repositories/page.repo";
import { getProjectMovers } from "#server/services/performance/movers";
import {
  getProjectOverview,
  getProjectTopQueries,
} from "#server/services/performance/overview";
import {
  getSearchPerformanceOverview,
  type SearchPerformanceComparison,
} from "#server/services/performance/search-performance-overview";
import { normalizePageKey } from "#server/services/performance/search-performance-bing";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_perf_dedup";
const USER_ID = "user_1";
const FIXED_NOW = new Date("2026-04-29T12:00:00.000Z");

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
  gscDailyAggregateChunked: vi.fn(),
  gscDailyQueryRankingDailyCounts: vi.fn(),
  gscDailyQueryClicksTotal: vi.fn(),
  gscDailyQueryTopQueriesByDateRange: vi.fn(),
  gscDailyQueryKeyStatsForQueries: vi.fn(),
  gscDailyQueryWeeklyBestPositions: vi.fn(),
  gscDailyPageRankingDailyCounts: vi.fn(),
  gscDailyPageAggregatedByDateRange: vi.fn(),
  gscDailyPageKeyStatsForPageUrls: vi.fn(),
  gscDailyPageWeeklyBestPagePositions: vi.fn(),
  keywordListByNormalizedQueries: vi.fn(),
  keywordFirstSeenDailyCounts: vi.fn(),
  keywordFirstSeenByNormalizedQueries: vi.fn(),
  pageListByProjectId: vi.fn(),
  pageFindByProjectAndIdentifiers: vi.fn(),
  pageFirstSeenDailyCounts: vi.fn(),
  unassignedDailySumByDateRange: vi.fn(),
  fetchReachTotals: vi.fn(),
  listTrackedKeywordMovements: vi.fn(),
  cwvListLatestTwoLcpByProjectId: vi.fn(),
  bingSiteFindByProjectIdWithConnection: vi.fn(),
  bingTrafficCoverage: vi.fn(),
  loadBingWindow: vi.fn(),
  loadBingWeeks: vi.fn(),
  loadBingFirstSeen: vi.fn(),
  loadBingWeekly: vi.fn(),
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

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  dailyAggregateByDateRangeChunked: mocks.gscDailyAggregateChunked,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  rankingKeywordDailyCounts: mocks.gscDailyQueryRankingDailyCounts,
  queryClicksTotal: mocks.gscDailyQueryClicksTotal,
  topQueriesByDateRange: mocks.gscDailyQueryTopQueriesByDateRange,
  keyStatsForQueries: mocks.gscDailyQueryKeyStatsForQueries,
  weeklyBestPositions: mocks.gscDailyQueryWeeklyBestPositions,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  rankingPageDailyCounts: mocks.gscDailyPageRankingDailyCounts,
  aggregatedPagesByDateRange: mocks.gscDailyPageAggregatedByDateRange,
  keyStatsForPageUrls: mocks.gscDailyPageKeyStatsForPageUrls,
  weeklyBestPagePositions: mocks.gscDailyPageWeeklyBestPagePositions,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  listByNormalizedQueries: mocks.keywordListByNormalizedQueries,
  firstSeenDailyCounts: mocks.keywordFirstSeenDailyCounts,
  firstSeenByNormalizedQueries: mocks.keywordFirstSeenByNormalizedQueries,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
  findByProjectAndIdentifiers: mocks.pageFindByProjectAndIdentifiers,
  firstSeenDailyCounts: mocks.pageFirstSeenDailyCounts,
}));

vi.mock("#server/repositories/unassigned-keyword-daily.repo", () => ({
  sumByDateRange: mocks.unassignedDailySumByDateRange,
}));

vi.mock("#server/services/performance/overview-reach", () => ({
  fetchReachTotals: mocks.fetchReachTotals,
}));

vi.mock("#server/services/serp/list", () => ({
  listTrackedKeywordMovements: mocks.listTrackedKeywordMovements,
}));

vi.mock("#server/repositories/cwv-run.repo", () => ({
  listLatestTwoLcpByProjectId: mocks.cwvListLatestTwoLcpByProjectId,
}));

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

function makeKeywordRow(
  id: number,
  query: string,
  normalizedQuery: string,
  firstSeenDate: string | null,
  lastSeenDate: string | null = "2026-04-28",
): KeywordQueryRow {
  return {
    id,
    cuid: `kq_${id}`,
    projectId: PROJECT_ID,
    query,
    normalizedQuery,
    firstSeenDate,
    lastSeenDate,
    targetPageId: null,
    targetPageUrl: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2026-04-28T00:00:00Z"),
  };
}

function makePageRow(
  id: number,
  url: string,
  title: string | null,
  firstSeenDate: string | null,
): PageRow {
  return {
    id,
    cuid: `page_${id}`,
    projectId: PROJECT_ID,
    url,
    title,
    canonicalUrl: null,
    statusCode: 200,
    finalStatusCode: 200,
    finalUrl: null,
    redirectCount: 0,
    xRobotsTag: null,
    metaRobots: null,
    robotsBlocked: false,
    firstSeenDate,
    lastSeenDate: "2026-04-28",
    lastStatusCheckAt: null,
    signalsCheckedAt: null,
    metaDescription: null,
    h1Count: null,
    h1Texts: null,
    headingSequence: null,
    wordCount: null,
    contentHash: null,
    imageCount: null,
    imagesMissingAlt: null,
    canonicalHeader: null,
    internalLinkCount: null,
    externalLinkCount: null,
    htmlTruncated: null,
    responseTimeMs: null,
    contentType: null,
    contentBytes: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2026-04-28T00:00:00Z"),
  };
}

function makeTopQueryRow(
  query: string,
  clicks: number,
  impressions: number,
  position: number,
  recentPos: number,
  previousPos: number,
) {
  return {
    query,
    clicks,
    impressions,
    position,
    recentWeightedPositionTotal: recentPos * 100,
    recentWeightTotal: 100,
    previousWeightedPositionTotal: previousPos * 100,
    previousWeightTotal: 100,
  };
}

describe("getProjectTopQueries / getProjectMovers slim path (9a)", () => {
  let keywordStore: Map<string, KeywordQueryRow>;

  beforeEach(() => {
    vi.clearAllMocks();
    keywordStore = new Map<string, KeywordQueryRow>();

    const unassignedRow = makeKeywordRow(
      0,
      UNASSIGNED_KEYWORD_QUERY,
      UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
      "2025-01-01",
    );
    keywordStore.set(unassignedRow.normalizedQuery, unassignedRow);

    for (let i = 1; i <= 10; i++) {
      // Leave query 9 without a keyword_queries row to exercise raw-query id fallback (`path: null`).
      if (i === 9) continue;
      const row = makeKeywordRow(i, `Query ${i}`, `query ${i}`, "2025-06-01");
      keywordStore.set(row.normalizedQuery, row);
    }

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: "https://example.com",
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);
    mocks.gscDailyAggregateChunked.mockResolvedValue([
      {
        date: "2026-04-10",
        clicks: 500,
        impressions: 10000,
        positionSum: 45000,
        positionCount: 10000,
      },
    ]);
    mocks.gscDailyQueryRankingDailyCounts.mockResolvedValue([]);
    mocks.gscDailyPageRankingDailyCounts.mockResolvedValue([]);
    mocks.keywordFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.pageFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.fetchReachTotals.mockResolvedValue({
      currentRankingTotals: {
        keywordsTop1: 1,
        keywordsTop3: 3,
        keywordsTop10: 10,
        keywordsTotal: 20,
        pagesTop10: 5,
        pagesTotal: 10,
        newKeywords: 2,
        newPages: 1,
      },
      previousRankingTotals: {
        keywordsTop1: 1,
        keywordsTop3: 2,
        keywordsTop10: 9,
        keywordsTotal: 18,
        pagesTop10: 4,
        pagesTotal: 9,
        newKeywords: 1,
        newPages: 1,
      },
    });
    mocks.gscDailyQueryClicksTotal.mockResolvedValue({ clicks: 400 });
    mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([]);
    mocks.pageListByProjectId.mockResolvedValue([
      makePageRow(1, "https://example.com/a", "Page A", "2025-01-01"),
    ]);
    mocks.pageFindByProjectAndIdentifiers.mockResolvedValue([]);
    mocks.cwvListLatestTwoLcpByProjectId.mockResolvedValue([]);
    mocks.listTrackedKeywordMovements.mockResolvedValue([]);
    mocks.keywordListByNormalizedQueries.mockImplementation(
      async (_projectId: number, keys: readonly string[]) => {
        const out: KeywordQueryRow[] = [];
        for (const key of new Set(keys)) {
          const hit = keywordStore.get(key);
          if (hit) out.push(hit);
        }
        return out;
      },
    );
  });

  it("matches getProjectOverview.topQueries bit-for-bit and drops GSC queries from full overview to 4", async () => {
    const rawTop10 = [
      makeTopQueryRow("Query 1", 300, 3000, 2.4, 2.0, 4.5), // change +2.5
      makeTopQueryRow("Query 2", 250, 2500, 5.1, 6.4, 3.2), // change -3.2
      makeTopQueryRow("Query 3", 200, 2000, 8.0, 8.0, 8.0), // change 0 (filtered out)
      makeTopQueryRow("Query 4", 180, 1800, 3.3, 2.1, 7.6), // change +5.5
      makeTopQueryRow("Query 5", 160, 1600, 9.5, 10.2, 8.4), // change -1.8
      makeTopQueryRow("Query 6", 140, 1400, 4.0, 3.5, 4.2), // change +0.7
      makeTopQueryRow("Query 7", 120, 1200, 6.2, 6.0, 6.1), // change +0.1
      makeTopQueryRow("Query 8", 100, 1000, 7.1, 7.5, 7.0), // change -0.5
      makeTopQueryRow("Query 9", 80, 800, 3.8, 1.2, 6.0), // change +4.8, no keyword_queries row -> path: null
      makeTopQueryRow("Query 10", 60, 600, 11.2, 10.0, 11.5), // change +1.5
    ];
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue(rawTop10);
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 10,
      impressions: 100,
    });

    // Reference: full getProjectOverview
    const fullOverview = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    vi.clearAllMocks();

    // Slim path: getProjectTopQueries
    const slimTopQueries = await getProjectTopQueries(
      PROJECT_ID,
      FILTERS,
      FIXED_NOW,
    );
    expect(slimTopQueries).toEqual(fullOverview.topQueries);

    // Exact 4 DB queries inside getProjectTopQueries:
    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.unassignedDailySumByDateRange).toHaveBeenCalledTimes(1);
    expect(mocks.gscDailyQueryTopQueriesByDateRange).toHaveBeenCalledTimes(1);
    expect(mocks.keywordListByNormalizedQueries).toHaveBeenCalledTimes(1);
    expect(
      mocks.keywordListByNormalizedQueries.mock.calls[0]?.[1],
    ).toHaveLength(11);

    // Zero heavy overview scans:
    expect(mocks.gscDailyAggregateChunked).not.toHaveBeenCalled();
    expect(mocks.gscDailyQueryRankingDailyCounts).not.toHaveBeenCalled();
    expect(mocks.gscDailyPageRankingDailyCounts).not.toHaveBeenCalled();
    expect(mocks.keywordFirstSeenDailyCounts).not.toHaveBeenCalled();
    expect(mocks.pageFirstSeenDailyCounts).not.toHaveBeenCalled();
    expect(mocks.fetchReachTotals).not.toHaveBeenCalled();
    expect(mocks.gscDailyQueryClicksTotal).not.toHaveBeenCalled();
    expect(mocks.gscDailyPageAggregatedByDateRange).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();

    vi.clearAllMocks();

    // End-to-end getProjectMovers
    const { movers } = await getProjectMovers(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    // Top 4 by |change|: Query 4 (+5.5), Query 9 (+4.8, path: null), Query 2 (-3.2), Query 1 (+2.5)
    expect(movers).toEqual([
      {
        key: "gsc-query-kq_4",
        source: "gsc",
        label: "Query 4",
        delta: 5.5,
        unit: "Positionen",
        current: "Pos. 3.3",
        before: 7.6,
        after: 2.1,
        path: "/search-console/keywords/kq_4",
      },
      {
        key: "gsc-query-Query 9",
        source: "gsc",
        label: "Query 9",
        delta: 4.8,
        unit: "Positionen",
        current: "Pos. 3.8",
        before: 6,
        after: 1.2,
        path: null,
      },
      {
        key: "gsc-query-kq_2",
        source: "gsc",
        label: "Query 2",
        delta: -3.2,
        unit: "Positionen",
        current: "Pos. 5.1",
        before: 3.2,
        after: 6.4,
        path: "/search-console/keywords/kq_2",
      },
      {
        key: "gsc-query-kq_1",
        source: "gsc",
        label: "Query 1",
        delta: 2.5,
        unit: "Positionen",
        current: "Pos. 2.4",
        before: 4.5,
        after: 2,
        path: "/search-console/keywords/kq_1",
      },
    ]);

    // Total getProjectMovers DB calls (excluding listTrackedKeywordMovements):
    // 1 requireProjectAccess + 4 GSC queries + 1 cwvRunRepo + 0 pageRepo (no LCP swings!) = 6
    expect(mocks.requireProjectAccess).toHaveBeenCalledTimes(1);
    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.unassignedDailySumByDateRange).toHaveBeenCalledTimes(1);
    expect(mocks.gscDailyQueryTopQueriesByDateRange).toHaveBeenCalledTimes(1);
    expect(mocks.keywordListByNormalizedQueries).toHaveBeenCalledTimes(1);
    expect(mocks.listTrackedKeywordMovements).toHaveBeenCalledTimes(1);
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.pageFindByProjectAndIdentifiers).not.toHaveBeenCalled();
    expect(mocks.cwvListLatestTwoLcpByProjectId).toHaveBeenCalledTimes(1);
    expect(mocks.gscDailyAggregateChunked).not.toHaveBeenCalled();
    expect(mocks.gscDailyPageAggregatedByDateRange).not.toHaveBeenCalled();
    expect(mocks.fetchReachTotals).not.toHaveBeenCalled();
  });

  it("runs cwv_runs in Wave 1 and fetches <= 4 pages via findByProjectAndIdentifiers (0 when no LCP swings)", async () => {
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue([]);
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 0,
      impressions: 0,
    });

    // Case 1: 6 pages with LCP swings (>= 0.5s) + 1 wobble (< 0.5s).
    // Only the top 4 regressions by delta may be requested via findByProjectAndIdentifiers.
    const allPages = Array.from({ length: 7 }, (_, idx) =>
      makePageRow(
        idx + 1,
        `https://example.com/p-${idx + 1}`,
        `Page ${idx + 1}`,
        "2025-01-01",
      ),
    );
    mocks.pageFindByProjectAndIdentifiers.mockImplementation(
      async (_projectId: number, ids: number[]) =>
        allPages.filter((p) => ids.includes(p.id)),
    );

    let wave1InFlight = 0;
    let cwvOverlappedWave1 = false;

    mocks.listTrackedKeywordMovements.mockImplementation(async () => {
      wave1InFlight += 1;
      await new Promise((r) => setTimeout(r, 20));
      wave1InFlight -= 1;
      return [];
    });
    mocks.cwvListLatestTwoLcpByProjectId.mockImplementation(async () => {
      if (wave1InFlight > 0) cwvOverlappedWave1 = true;
      wave1InFlight += 1;
      await new Promise((r) => setTimeout(r, 10));
      wave1InFlight -= 1;
      return [
        // page 1: +0.6s
        { pageId: 1, lcp: 2.6, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 1, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 2: +2.4s (top 1)
        { pageId: 2, lcp: 4.4, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 2, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 3: -1.5s (improvement, ranks 6th when sorted desc)
        { pageId: 3, lcp: 2.0, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 3, lcp: 3.5, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 4: +1.8s (top 2)
        { pageId: 4, lcp: 3.8, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 4, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 5: +1.2s (top 3)
        { pageId: 5, lcp: 3.2, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 5, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 6: +0.9s (top 4)
        { pageId: 6, lcp: 2.9, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 6, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
        // page 7: +0.3s wobble (filtered out)
        { pageId: 7, lcp: 2.3, capturedAt: new Date("2026-04-28T00:00:00Z") },
        { pageId: 7, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
      ];
    });

    const { movers } = await getProjectMovers(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    expect(cwvOverlappedWave1).toBe(true);
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.pageFindByProjectAndIdentifiers).toHaveBeenCalledTimes(1);
    expect(mocks.pageFindByProjectAndIdentifiers).toHaveBeenCalledWith(
      PROJECT_ID,
      [2, 4, 5, 6],
      [],
    );
    expect(movers.map((m) => [m.key, m.label, m.delta, m.path])).toEqual([
      ["onpage-lcp-2", "https://example.com/p-2", 2.4, "/onpage/pages/page_2"],
      ["onpage-lcp-4", "https://example.com/p-4", 1.8, "/onpage/pages/page_4"],
      ["onpage-lcp-5", "https://example.com/p-5", 1.2, "/onpage/pages/page_5"],
      ["onpage-lcp-6", "https://example.com/p-6", 0.9, "/onpage/pages/page_6"],
    ]);

    // Case 2: Only sub-0.5s wobble -> 0 page queries
    vi.clearAllMocks();
    mocks.listTrackedKeywordMovements.mockResolvedValue([]);
    mocks.cwvListLatestTwoLcpByProjectId.mockResolvedValue([
      { pageId: 7, lcp: 2.3, capturedAt: new Date("2026-04-28T00:00:00Z") },
      { pageId: 7, lcp: 2.0, capturedAt: new Date("2026-04-20T00:00:00Z") },
    ]);

    const { movers: noSwings } = await getProjectMovers(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );
    expect(noSwings).toEqual([]);
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.pageFindByProjectAndIdentifiers).not.toHaveBeenCalled();
  });

  it("preserves #10 query displacement when high unassignedClicks enters the top 10", async () => {
    // Query 10 has the lowest clicks (20) but the HUGE position swing (+15.0).
    // High unassignedClicks (500) must take slot #1 and push Query 10 out of top 10,
    // matching getProjectOverview bit-for-bit.
    const rawTop10 = [
      makeTopQueryRow("Query 1", 300, 3000, 2.0, 2.0, 3.0), // +1.0
      makeTopQueryRow("Query 2", 250, 2500, 3.0, 3.0, 4.0), // +1.0
      makeTopQueryRow("Query 3", 200, 2000, 4.0, 4.0, 5.0), // +1.0
      makeTopQueryRow("Query 4", 180, 1800, 5.0, 5.0, 6.0), // +1.0
      makeTopQueryRow("Query 5", 160, 1600, 6.0, 6.0, 6.0), // 0
      makeTopQueryRow("Query 6", 140, 1400, 7.0, 7.0, 7.0), // 0
      makeTopQueryRow("Query 7", 120, 1200, 8.0, 8.0, 8.0), // 0
      makeTopQueryRow("Query 8", 100, 1000, 9.0, 9.0, 9.0), // 0
      makeTopQueryRow("Query 9", 80, 800, 10.0, 10.0, 10.0), // 0
      makeTopQueryRow("Query 10", 20, 200, 5.0, 2.0, 17.0), // +15.0 (displaced!)
    ];
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue(rawTop10);
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 500,
      impressions: 4000,
    });

    const fullOverview = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );
    const slimTopQueries = await getProjectTopQueries(
      PROJECT_ID,
      FILTERS,
      FIXED_NOW,
    );

    expect(slimTopQueries).toEqual(fullOverview.topQueries);
    expect(slimTopQueries).toHaveLength(10);
    expect(slimTopQueries[0]).toMatchObject({
      query: UNASSIGNED_KEYWORD_QUERY,
      clicks: 500,
      isSynthetic: true,
    });
    expect(slimTopQueries.some((q) => q.query === "Query 10")).toBe(false);

    const { movers } = await getProjectMovers(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );
    // Displaced Query 10 (+15.0) must NOT appear in movers, nor may the synthetic row.
    expect(movers.map((m) => m.label)).toEqual([
      "Query 1",
      "Query 2",
      "Query 3",
      "Query 4",
    ]);
  });

  it("forwards country filter to unassignedKeywordDailyRepo and short-circuits when no properties exist", async () => {
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue([
      makeTopQueryRow("Query 1", 100, 1000, 3.0, 2.0, 5.0),
    ]);
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 0,
      impressions: 0,
    });

    await getProjectTopQueries(
      PROJECT_ID,
      { ...FILTERS, country: "DEU" },
      FIXED_NOW,
    );
    expect(mocks.unassignedDailySumByDateRange).toHaveBeenCalledWith(
      [10],
      FILTERS.startDate,
      FILTERS.endDate,
      "DEU",
    );

    vi.clearAllMocks();
    await getProjectTopQueries(PROJECT_ID, FILTERS, FIXED_NOW);
    expect(mocks.unassignedDailySumByDateRange).toHaveBeenCalledWith(
      [10],
      FILTERS.startDate,
      FILTERS.endDate,
      UNASSIGNED_KEYWORD_COUNTRY_ALL,
    );

    // Zero properties -> 1 query total, returns []
    vi.clearAllMocks();
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([]);
    const empty = await getProjectTopQueries(PROJECT_ID, FILTERS, FIXED_NOW);
    expect(empty).toEqual([]);
    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.unassignedDailySumByDateRange).not.toHaveBeenCalled();
    expect(mocks.gscDailyQueryTopQueriesByDateRange).not.toHaveBeenCalled();
    expect(mocks.keywordListByNormalizedQueries).not.toHaveBeenCalled();
  });
});

describe('getSearchPerformanceOverview("all") scan deduplication (9b)', () => {
  let keywordStore: Map<string, KeywordQueryRow>;
  let pageRows: PageRow[];

  beforeEach(() => {
    vi.clearAllMocks();
    keywordStore = new Map<string, KeywordQueryRow>();

    const rows: KeywordQueryRow[] = [
      makeKeywordRow(
        0,
        UNASSIGNED_KEYWORD_QUERY,
        UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        "2025-01-01",
      ),
      makeKeywordRow(1, "Shared Query", "shared query", "2025-06-01"),
      makeKeywordRow(2, "Google Only", "google only", "2026-04-05"),
      makeKeywordRow(3, "Bing Top Query", "bing top query", "2025-03-10"),
      makeKeywordRow(4, "Bing Tail Query", "bing tail query", "2025-02-15"),
      makeKeywordRow(5, "Bing Null First", "bing null first", null),
    ];
    for (const row of rows) {
      keywordStore.set(row.normalizedQuery, row);
    }

    pageRows = [
      makePageRow(1, "https://example.com/shared", "Shared Page", "2025-02-01"),
      makePageRow(2, "https://example.com/bing", "Bing Page", "2026-04-10"),
    ];

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: "https://example.com",
    });
    mocks.bingSiteFindByProjectIdWithConnection.mockResolvedValue({
      site: { id: 55, status: "active" },
      connection: { status: "active", tokenExpiresAt: null },
    });
    mocks.bingTrafficCoverage.mockResolvedValue({
      firstDate: "2025-01-01",
      lastDate: "2026-04-28",
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);

    // Distinct current and previous daily aggregates so avgPosition has unrounded
    // decimals (current: 317/100 = 3.17, previous: 423/100 = 4.23456 -> exact unrounded check)
    mocks.gscDailyAggregateChunked.mockImplementation(
      async (_propertyIds: number[], startDate: string) => {
        if (startDate === FILTERS.startDate) {
          return [
            {
              date: "2026-04-10",
              clicks: 120,
              impressions: 1000,
              positionSum: 3174,
              positionCount: 1000,
            },
          ];
        }
        return [
          {
            date: "2026-03-15",
            clicks: 90,
            impressions: 800,
            positionSum: 3387.648,
            positionCount: 800,
          },
        ];
      },
    );

    mocks.gscDailyQueryRankingDailyCounts.mockResolvedValue([]);
    mocks.gscDailyPageRankingDailyCounts.mockResolvedValue([]);
    mocks.keywordFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.pageFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.fetchReachTotals.mockResolvedValue({
      currentRankingTotals: {
        keywordsTop1: 2,
        keywordsTop3: 5,
        keywordsTop10: 12,
        keywordsTotal: 25,
        pagesTop10: 4,
        pagesTotal: 8,
        newKeywords: 3,
        newPages: 1,
      },
      previousRankingTotals: {
        keywordsTop1: 1,
        keywordsTop3: 4,
        keywordsTop10: 10,
        keywordsTotal: 20,
        pagesTop10: 3,
        pagesTotal: 7,
        newKeywords: 2,
        newPages: 1,
      },
    });
    mocks.gscDailyQueryClicksTotal.mockResolvedValue({ clicks: 110 });
    mocks.unassignedDailySumByDateRange.mockResolvedValue({
      clicks: 10,
      impressions: 100,
    });
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue([
      makeTopQueryRow("Shared Query", 80, 600, 2.5, 2.0, 3.0),
      makeTopQueryRow("Google Only", 30, 300, 4.0, 3.5, 4.5),
    ]);
    mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([
      {
        pageId: 1,
        pageUrl: "https://example.com/shared",
        clicks: 90,
        impressions: 700,
        position: 2.8,
        recentWeightedPositionTotal: 250,
        recentWeightTotal: 100,
        previousWeightedPositionTotal: 320,
        previousWeightTotal: 100,
      },
    ]);
    mocks.pageListByProjectId.mockResolvedValue(pageRows);

    mocks.keywordListByNormalizedQueries.mockImplementation(
      async (_projectId: number, keys: readonly string[]) => {
        const out: KeywordQueryRow[] = [];
        for (const key of new Set(keys)) {
          const hit = keywordStore.get(key);
          if (hit) out.push(hit);
        }
        return out;
      },
    );
    mocks.keywordFirstSeenByNormalizedQueries.mockImplementation(async () => {
      throw new Error(
        "firstSeenByNormalizedQueries must NOT be called (merged into listByNormalizedQueries)",
      );
    });

    mocks.loadBingWindow.mockImplementation(
      async (_siteId: number, startDate: string) => {
        const isCurrent = startDate === FILTERS.startDate;
        return {
          bounds: isCurrent
            ? { from: "2026-04-06", to: "2026-04-20" }
            : { from: "2026-03-09", to: "2026-03-23" },
          traffic: [
            {
              date: isCurrent ? "2026-04-10" : "2026-03-15",
              clicks: isCurrent ? 40 : 30,
              impressions: isCurrent ? 500 : 400,
            },
          ],
          weekly: {
            clicks: isCurrent ? 40 : 30,
            impressions: isCurrent ? 500 : 400,
            position: isCurrent ? 4.2 : 5.1,
          },
          queries: new Map([
            [
              "shared query",
              {
                key: "shared query",
                clicks: isCurrent ? 25 : 20,
                impressions: isCurrent ? 300 : 250,
                impressionPosition: isCurrent ? 3.5 : 4.0,
              },
            ],
            [
              "bing top query",
              {
                key: "bing top query",
                clicks: isCurrent ? 15 : 10,
                impressions: isCurrent ? 200 : 150,
                impressionPosition: isCurrent ? 5.0 : 6.0,
              },
            ],
          ]),
          pages: new Map([
            [
              normalizePageKey("https://example.com/bing")!,
              {
                key: normalizePageKey("https://example.com/bing")!,
                clicks: isCurrent ? 20 : 15,
                impressions: isCurrent ? 250 : 200,
                impressionPosition: isCurrent ? 4.5 : 5.5,
              },
            ],
          ]),
          pageUrls: new Map([
            [
              normalizePageKey("https://example.com/bing")!,
              "https://example.com/bing",
            ],
          ]),
          queryLookupKeys: ["shared query", "bing top query"],
          pageLookupKeys: ["https://example.com/bing"],
        };
      },
    );

    mocks.loadBingWeeks.mockResolvedValue({
      from: "2026-04-06",
      to: "2026-04-20",
      anchors: [],
      droppedPartial: 0,
    });
    mocks.loadBingFirstSeen.mockResolvedValue({
      queries: new Map([
        ["shared query", "2026-04-06"], // known in Google earlier (2025-06-01) -> NOT new
        ["bing top query", "2026-04-06"], // known in Google earlier (2025-03-10) -> NOT new
        ["bing tail query", "2026-04-13"], // known in Google earlier (2025-02-15) -> NOT new
        ["bing null first", "2026-04-13"], // firstSeenDate is null in Google -> counts as new
        ["brand new bing query", "2026-04-13"], // absent from Google -> counts as new
        [UNASSIGNED_KEYWORD_NORMALIZED_QUERY, "2026-04-13"], // unassigned excluded from Google first-seen
      ]),
      pages: new Map([
        [normalizePageKey("https://example.com/shared")!, "2026-04-06"], // known in Google 2025-02-01 -> NOT new
        [normalizePageKey("https://example.com/brand-new-bing")!, "2026-04-13"], // absent from Google -> counts as new
      ]),
      queryCoverageFirst: "2025-01-01",
      pageCoverageFirst: "2025-01-01",
    });
    mocks.loadBingWeekly.mockResolvedValue({
      totals: new Map(),
      queryRows: [],
      pageRows: [],
    });

    mocks.gscDailyQueryKeyStatsForQueries.mockResolvedValue([
      {
        key: "shared query",
        clicks: 80,
        impressions: 600,
        bestPosition: 2,
        impressionPosition: 2.5,
      },
    ]);
    mocks.gscDailyPageKeyStatsForPageUrls.mockResolvedValue([]);
    mocks.gscDailyQueryWeeklyBestPositions.mockResolvedValue([]);
    mocks.gscDailyPageWeeklyBestPagePositions.mockResolvedValue([]);
  });

  it("eliminates all 5 duplicate scans while producing bit-for-bit identical KPIs, deltas, new counts, and top lists", async () => {
    let comparison: SearchPerformanceComparison | null = null;
    const result = await getSearchPerformanceOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
      FIXED_NOW,
      (c) => {
        comparison = c;
      },
    );

    // 1. Zero duplicate googleKpis scan: dailyAggregateByDateRangeChunked runs ONLY twice (current + previous in overview.ts)
    expect(mocks.gscDailyAggregateChunked).toHaveBeenCalledTimes(2);
    // 2. Single gsc_properties lookup (down from 2)
    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    // 3. Single pages dump (down from 2)
    expect(mocks.pageListByProjectId).toHaveBeenCalledTimes(1);
    // 4. Zero separate firstSeenByNormalizedQueries call (merged into listByNormalizedQueries)
    expect(mocks.keywordFirstSeenByNormalizedQueries).not.toHaveBeenCalled();
    // 5. Exactly 2 listByNormalizedQueries calls total:
    //    - call #1 inside getProjectOverview (Google top queries + unassigned)
    //    - call #2 combined in search-performance-overview.ts (Bing top + Bing firstSeen, minus keys already queried!)
    expect(mocks.keywordListByNormalizedQueries).toHaveBeenCalledTimes(2);
    const overviewLookupKeys = new Set(
      mocks.keywordListByNormalizedQueries.mock.calls[0]?.[1] as string[],
    );
    const spLookupKeys = mocks.keywordListByNormalizedQueries.mock
      .calls[1]?.[1] as string[];
    // Must NOT re-query "shared query", "google only", or UNASSIGNED_KEYWORD_NORMALIZED_QUERY
    for (const key of spLookupKeys) {
      expect(overviewLookupKeys.has(key)).toBe(false);
    }
    expect(new Set(spLookupKeys)).toEqual(
      new Set([
        "bing top query",
        "bing tail query",
        "bing null first",
        "brand new bing query",
      ]),
    );

    // Verify exact combined KPIs & comparison totals (using unrounded previousTotals: 3387.648 / 800 = 4.23456)
    // Current: Google(120 clicks, 1000 impr, pos 3.17 rounded in overview) + Bing(40 clicks, 500 impr, pos 4.2)
    //   avgPosition = (3.17 * 1000 + 4.2 * 500) / 1500 = 5270 / 1500 = 3.513333... -> 3.51
    // Previous: Google(90 clicks, 800 impr, pos 4.23456 unrounded from previousTotals) + Bing(30 clicks, 400 impr, pos 5.1)
    //   avgPosition = (4.23456 * 800 + 5.1 * 400) / 1200 = (3387.648 + 2040) / 1200 = 4.52304
    expect(result.totalClicks).toBe(160);
    expect(result.totalImpressions).toBe(1500);
    expect(result.avgPosition).toBe(3.51);
    expect(comparison).not.toBeNull();
    expect(comparison!.sources).toEqual(["google", "bing"]);
    expect(comparison!.previous.totalClicks).toBe(120);
    expect(comparison!.previous.totalImpressions).toBe(1200);
    expect(comparison!.previous.avgPosition).toBeCloseTo(
      (3387.648 + 2040) / 1200,
      10,
    );

    // Verify newKeywordsTotal uses merged googleKeywordFirst correctly:
    // Google newKeywords = 3.
    // Bing first.queries in [2026-04-06..2026-04-20]:
    //   - "shared query": googleFirst = 2025-06-01 (< 2026-04-01) -> excluded
    //   - "bing top query": googleFirst = 2025-03-10 (< 2026-04-01) -> excluded
    //   - "bing tail query": googleFirst = 2025-02-15 (< 2026-04-01) -> excluded
    //   - "bing null first": googleFirst absent -> +1
    //   - "brand new bing query": googleFirst absent -> +1
    //   - UNASSIGNED_KEYWORD_NORMALIZED_QUERY: excluded from googleFirst -> +1 (matches legacy firstSeenByNormalizedQueries!)
    // Total newKeywordsTotal = 3 + 3 = 6
    expect(result.newKeywordsTotal).toBe(6);

    // Verify newPagesTotal uses reused pageIdentityRows:
    // Google newPages = 1; Bing "https://example.com/shared" known in 2025-02-01 (excluded),
    // "https://example.com/brand-new-bing" absent from Google (+1) => 2
    expect(result.newPagesTotal).toBe(2);

    // Verify topQueries resolves cuids and firstSeenDate from both overviewContext and extraKeywordRows
    expect(result.topQueries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "kq_1",
          query: "Shared Query",
          clicks: 105,
          firstSeenDate: "2025-06-01",
        }),
        expect.objectContaining({
          id: "kq_2",
          query: "Google Only",
          clicks: 30,
          firstSeenDate: "2026-04-05",
        }),
        expect.objectContaining({
          id: "kq_3",
          query: "bing top query",
          clicks: 15,
          firstSeenDate: "2025-03-10",
        }),
      ]),
    );

    // Verify topPages resolves page identities from reused pageIdentityRows
    expect(result.topPages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "page_1",
          url: "https://example.com/shared",
          title: "Shared Page",
        }),
        expect.objectContaining({
          id: "page_2",
          url: "https://example.com/bing",
          title: "Bing Page",
        }),
      ]),
    );
  });

  it("handles source='all' with 0 GSC properties cleanly (falls back to single pages fetch and zero previous KPIs)", async () => {
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([]);

    let comparison: SearchPerformanceComparison | null = null;
    const result = await getSearchPerformanceOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
      FIXED_NOW,
      (c) => {
        comparison = c;
      },
    );

    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.gscDailyAggregateChunked).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).toHaveBeenCalledTimes(1);
    expect(mocks.keywordFirstSeenByNormalizedQueries).not.toHaveBeenCalled();
    expect(mocks.keywordListByNormalizedQueries).toHaveBeenCalledTimes(1);

    // Bing-only KPIs still computed cleanly
    expect(result.totalClicks).toBe(40);
    expect(result.totalImpressions).toBe(500);
    expect(comparison!.previous.totalClicks).toBe(30);
    expect(comparison!.previous.totalImpressions).toBe(400);
    expect(result.topPages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "page_2",
          url: "https://example.com/bing",
          title: "Bing Page",
        }),
      ]),
    );
  });

  it("overlaps independent Bing reads with getProjectOverview without exceeding concurrency 2 on GSC hypertables", async () => {
    let overviewFinished = false;
    let bingStartedBeforeOverviewFinished = false;
    let inFlightGscHypertable = 0;
    let maxInFlightGscHypertable = 0;

    const trackGsc = async <T>(fn: () => Promise<T>): Promise<T> => {
      inFlightGscHypertable += 1;
      maxInFlightGscHypertable = Math.max(
        maxInFlightGscHypertable,
        inFlightGscHypertable,
      );
      try {
        await Promise.resolve();
        return await fn();
      } finally {
        inFlightGscHypertable -= 1;
      }
    };

    mocks.pageListByProjectId.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      overviewFinished = true;
      return pageRows;
    });

    const originalLoadBingWindow =
      mocks.loadBingWindow.getMockImplementation()!;
    mocks.loadBingWindow.mockImplementation(
      async (siteId: number, startDate: string, endDate: string) => {
        if (!overviewFinished) bingStartedBeforeOverviewFinished = true;
        return originalLoadBingWindow(siteId, startDate, endDate);
      },
    );

    const origDaily = mocks.gscDailyAggregateChunked.getMockImplementation()!;
    mocks.gscDailyAggregateChunked.mockImplementation((...args: unknown[]) =>
      trackGsc(() => origDaily(...args)),
    );
    mocks.gscDailyQueryKeyStatsForQueries.mockImplementation(() =>
      trackGsc(async () => []),
    );
    mocks.gscDailyPageKeyStatsForPageUrls.mockImplementation(() =>
      trackGsc(async () => []),
    );

    await getSearchPerformanceOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
      FIXED_NOW,
    );

    expect(bingStartedBeforeOverviewFinished).toBe(true);
    expect(maxInFlightGscHypertable).toBeLessThanOrEqual(2);
  });
});
