import { beforeEach, describe, expect, it, vi } from "vitest";

import { getProjectOverview } from "../overview";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  findByProjectIds: vi.fn(),
  listKeywordsByProjectId: vi.fn(),
  firstSeenKeywordDailyCounts: vi.fn(),
  dailyAggregateByDateRangeChunked: vi.fn(),
  rankingKeywordDailyCounts: vi.fn(),
  rankingPageDailyCounts: vi.fn(),
  firstSeenPageDailyCounts: vi.fn(),
  fetchReachTotals: vi.fn(),
  queryClicksTotal: vi.fn(),
  unassignedSumByDateRange: vi.fn(),
  topQueriesByDateRange: vi.fn(),
  aggregatedPagesByDateRange: vi.fn(),
  listPagesByProjectId: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.findByProjectIds,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  listByNormalizedQueries: mocks.listKeywordsByProjectId,
  firstSeenDailyCounts: mocks.firstSeenKeywordDailyCounts,
}));

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  dailyAggregateByDateRangeChunked: mocks.dailyAggregateByDateRangeChunked,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  rankingKeywordDailyCounts: mocks.rankingKeywordDailyCounts,
  queryClicksTotal: mocks.queryClicksTotal,
  topQueriesByDateRange: mocks.topQueriesByDateRange,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  rankingPageDailyCounts: mocks.rankingPageDailyCounts,
  aggregatedPagesByDateRange: mocks.aggregatedPagesByDateRange,
}));

vi.mock("#server/repositories/page.repo", () => ({
  firstSeenDailyCounts: mocks.firstSeenPageDailyCounts,
  listByProjectId: mocks.listPagesByProjectId,
}));

vi.mock("#server/repositories/unassigned-keyword-daily.repo", () => ({
  sumByDateRange: mocks.unassignedSumByDateRange,
}));

vi.mock("#server/services/performance/overview-reach", () => ({
  fetchReachTotals: mocks.fetchReachTotals,
}));

const FILTERS: ProjectPerformanceRequestFilters = {
  range: "28d",
  country: "all",
  startDate: "2026-03-01",
  endDate: "2026-03-28",
  compare: "previous",
};

const NOW = new Date("2026-03-29T12:00:00.000Z");

describe("getProjectOverview topPages pre-aggregation buffer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({ id: 42, cuid: "proj_1" });
    mocks.findByProjectIds.mockResolvedValue([{ id: 10 }]);
    mocks.listKeywordsByProjectId.mockResolvedValue([]);
    mocks.dailyAggregateByDateRangeChunked.mockResolvedValue([]);
    mocks.rankingKeywordDailyCounts.mockResolvedValue([]);
    mocks.rankingPageDailyCounts.mockResolvedValue([]);
    mocks.firstSeenKeywordDailyCounts.mockResolvedValue([]);
    mocks.firstSeenPageDailyCounts.mockResolvedValue([]);
    mocks.fetchReachTotals.mockResolvedValue({
      currentRankingTotals: {
        keywordsTotal: 0,
        pagesTotal: 0,
        keywordsTop1Total: 0,
        keywordsTop3Total: 0,
        keywordsTop10Total: 0,
        pagesTop10Total: 0,
        newKeywordsTotal: 0,
        newPagesTotal: 0,
      },
      previousRankingTotals: {
        keywordsTotal: 0,
        pagesTotal: 0,
        keywordsTop1Total: 0,
        keywordsTop3Total: 0,
        keywordsTop10Total: 0,
        pagesTop10Total: 0,
        newKeywordsTotal: 0,
        newPagesTotal: 0,
      },
    });
    mocks.queryClicksTotal.mockResolvedValue({ clicks: 0 });
    mocks.unassignedSumByDateRange.mockResolvedValue({
      clicks: 0,
      impressions: 0,
    });
    mocks.topQueriesByDateRange.mockResolvedValue([]);
  });

  it("fetches up to 50 pre-aggregated page rows so unattributed and canonical-variant top rows do not starve topPages", async () => {
    const pageIdentities = [
      // Page 1 has 3 canonical variants that collapse into 1 output row
      {
        id: 1,
        cuid: "page_1",
        url: "https://example.com/page-1/",
        title: "Page 1",
        canonicalUrl: "https://example.com/page-1/",
      },
      {
        id: 2,
        cuid: "page_1_http",
        url: "http://example.com/page-1",
        title: "Page 1",
        canonicalUrl: "https://example.com/page-1/",
      },
      {
        id: 3,
        cuid: "page_1_www",
        url: "https://www.example.com/page-1/",
        title: "Page 1",
        canonicalUrl: "https://example.com/page-1/",
      },
      // Pages 2..12 are distinct canonical pages
      ...Array.from({ length: 11 }, (_, idx) => ({
        id: idx + 10,
        cuid: `page_${idx + 2}`,
        url: `https://example.com/page-${idx + 2}/`,
        title: `Page ${idx + 2}`,
        canonicalUrl: `https://example.com/page-${idx + 2}/`,
      })),
    ];
    mocks.listPagesByProjectId.mockResolvedValue(pageIdentities);

    // Top 7 raw rows are unattributed orphans (would have eaten 7 of 10 slots previously),
    // next 3 raw rows are canonical variants of page_1 (collapsing to 1 page),
    // followed by 11 distinct attributed pages (ranks 11..21 in raw SQL output).
    const rawTopPages = [
      ...Array.from({ length: 7 }, (_, idx) => ({
        pageId: null,
        pageUrl: `https://example.com/orphan-${idx + 1}/`,
        clicks: 200 - idx,
        impressions: 2000,
        position: 3,
        recentWeightedPositionTotal: 30,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 30,
        previousWeightTotal: 10,
      })),
      {
        pageId: 1,
        pageUrl: "https://example.com/page-1/",
        clicks: 100,
        impressions: 1000,
        position: 4,
        recentWeightedPositionTotal: 40,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 50,
        previousWeightTotal: 10,
      },
      {
        pageId: 2,
        pageUrl: "http://example.com/page-1",
        clicks: 30,
        impressions: 300,
        position: 5,
        recentWeightedPositionTotal: 50,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 50,
        previousWeightTotal: 10,
      },
      {
        pageId: 3,
        pageUrl: "https://www.example.com/page-1/",
        clicks: 20,
        impressions: 200,
        position: 6,
        recentWeightedPositionTotal: 60,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 60,
        previousWeightTotal: 10,
      },
      ...Array.from({ length: 11 }, (_, idx) => ({
        pageId: idx + 10,
        pageUrl: `https://example.com/page-${idx + 2}/`,
        clicks: 90 - idx * 5,
        impressions: 900,
        position: 6 + idx * 0.5,
        recentWeightedPositionTotal: 60,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 60,
        previousWeightTotal: 10,
      })),
    ];
    mocks.aggregatedPagesByDateRange.mockResolvedValue(rawTopPages);

    const overview = await getProjectOverview("user_1", "proj_1", FILTERS, NOW);

    expect(mocks.aggregatedPagesByDateRange).toHaveBeenCalledWith(
      [10],
      "2026-03-01",
      "2026-03-28",
      "all",
      "2026-03-22",
      "2026-03-15",
      50,
    );

    const topPages = overview.topPages as Array<{
      id: string;
      url: string;
      clicks: number;
    }>;
    // Output remains capped at 10 (ample for the 5-row Search Console overview card)
    expect(topPages).toHaveLength(10);
    // The 3 canonical variants of page_1 merged into a single top row (100 + 30 + 20 = 150)
    expect(topPages[0]).toMatchObject({
      id: "page_1",
      url: "https://example.com/page-1/",
      clicks: 150,
    });
    expect(topPages[1]?.id).toBe("page_2");
    expect(topPages[9]?.id).toBe("page_10");
    // Unattributed clicks across the 7 orphan rows: 200 + 199 + ... + 194 = 1379
    expect(overview.unattributedPageClicks).toBe(1379);
  });
});
