import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KeywordQueryRow } from "#server/repositories/keyword-query.repo";
import type { PageRow } from "#server/repositories/page.repo";
import {
  getProjectOverview,
  type ProjectOverviewContext,
} from "#server/services/performance/overview";
import { fetchReachTotals } from "#server/services/performance/overview-reach";
import { createConcurrencyLimiter } from "#server/utils/concurrency";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { ProjectPerformanceKpiTotals } from "#server/utils/project-performance-kpi-deltas";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_wave_collapse";
const USER_ID = "user_1";
const FIXED_NOW = new Date("2026-04-29T12:00:00.000Z");

const FILTERS: ProjectPerformanceRequestFilters = {
  startDate: "2026-04-01",
  endDate: "2026-04-28",
  country: "all",
  compare: "previous",
  brand: "all",
};

// Previous 28-day window for 2026-04-01..2026-04-28 is 2026-03-04..2026-03-31.
const PREV_START = "2026-03-04";
const PREV_END = "2026-03-31";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  gscDailyAggregateChunked: vi.fn(),
  gscDailyQueryRankingDailyCounts: vi.fn(),
  gscDailyQueryKeywordReachCounts: vi.fn(),
  gscDailyQueryClicksTotal: vi.fn(),
  gscDailyQueryTopQueriesByDateRange: vi.fn(),
  gscDailyPageRankingDailyCounts: vi.fn(),
  gscDailyPageReachCounts: vi.fn(),
  gscDailyPageAggregatedByDateRange: vi.fn(),
  keywordFirstSeenDailyCounts: vi.fn(),
  keywordFirstSeenCount: vi.fn(),
  keywordListByNormalizedQueries: vi.fn(),
  pageFirstSeenDailyCounts: vi.fn(),
  pageFirstSeenCount: vi.fn(),
  pageListByProjectId: vi.fn(),
  unassignedDailySumByDateRange: vi.fn(),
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
  keywordReachCounts: mocks.gscDailyQueryKeywordReachCounts,
  queryClicksTotal: mocks.gscDailyQueryClicksTotal,
  topQueriesByDateRange: mocks.gscDailyQueryTopQueriesByDateRange,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  rankingPageDailyCounts: mocks.gscDailyPageRankingDailyCounts,
  pageReachCounts: mocks.gscDailyPageReachCounts,
  aggregatedPagesByDateRange: mocks.gscDailyPageAggregatedByDateRange,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  firstSeenDailyCounts: mocks.keywordFirstSeenDailyCounts,
  firstSeenCount: mocks.keywordFirstSeenCount,
  listByNormalizedQueries: mocks.keywordListByNormalizedQueries,
}));

vi.mock("#server/repositories/page.repo", () => ({
  firstSeenDailyCounts: mocks.pageFirstSeenDailyCounts,
  firstSeenCount: mocks.pageFirstSeenCount,
  listByProjectId: mocks.pageListByProjectId,
}));

vi.mock("#server/repositories/unassigned-keyword-daily.repo", () => ({
  sumByDateRange: mocks.unassignedDailySumByDateRange,
}));

function makeKeywordRow(
  id: number,
  query: string,
  normalizedQuery: string,
): KeywordQueryRow {
  return {
    id,
    cuid: `kq_${id}`,
    projectId: PROJECT_ID,
    query,
    normalizedQuery,
    firstSeenDate: "2026-04-02",
    lastSeenDate: "2026-04-28",
    targetPageId: null,
    targetPageUrl: null,
    createdAt: new Date("2026-04-02T00:00:00Z"),
    updatedAt: new Date("2026-04-28T00:00:00Z"),
  };
}

function makePageRow(id: number, url: string, title: string): PageRow {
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
    firstSeenDate: "2026-04-03",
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
    createdAt: new Date("2026-04-03T00:00:00Z"),
    updatedAt: new Date("2026-04-28T00:00:00Z"),
  };
}

function wireStandardFixture() {
  mocks.requireProjectAccess.mockResolvedValue({
    id: PROJECT_ID,
    cuid: PROJECT_CUID,
  });
  mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);

  mocks.gscDailyAggregateChunked.mockImplementation(
    async (_propertyIds: number[], startDate: string) => {
      if (startDate === FILTERS.startDate) {
        return [
          {
            date: "2026-04-01",
            clicks: 60,
            impressions: 600,
            positionSum: 1500,
            positionCount: 600,
          },
          {
            date: "2026-04-02",
            clicks: 40,
            impressions: 400,
            positionSum: 1600,
            positionCount: 400,
          },
        ];
      }
      return [
        {
          date: "2026-03-10",
          clicks: 80,
          impressions: 1000,
          positionSum: 4000,
          positionCount: 1000,
        },
      ];
    },
  );

  mocks.gscDailyQueryRankingDailyCounts.mockResolvedValue([
    { date: "2026-04-01", top1: "2", top3: "5", top10: "11" },
    { date: "2026-04-02", top1: "3", top3: "6", top10: "12" },
  ]);
  mocks.gscDailyPageRankingDailyCounts.mockResolvedValue([
    { date: "2026-04-01", top10: "4" },
    { date: "2026-04-02", top10: "5" },
  ]);

  // String counts mirror postgres-js bigint serialization for COUNT(*).
  mocks.keywordFirstSeenDailyCounts.mockResolvedValue([
    { date: "2026-04-01", count: "4" },
    { date: "2026-04-02", count: "7" },
    { date: "2026-04-15", count: "2" },
  ]);
  mocks.pageFirstSeenDailyCounts.mockResolvedValue([
    { date: "2026-04-01", count: "1" },
    { date: "2026-04-10", count: "3" },
  ]);

  mocks.gscDailyQueryKeywordReachCounts.mockImplementation(
    async (_propertyIds: number[], startDate: string) =>
      startDate === FILTERS.startDate
        ? { top1: "3", top3: "8", top10: "20", total: "45" }
        : { top1: "2", top3: "6", top10: "17", total: "40" },
  );
  mocks.gscDailyPageReachCounts.mockImplementation(
    async (_propertyIds: number[], startDate: string) =>
      startDate === FILTERS.startDate
        ? { top10: "7", total: "15" }
        : { top10: "5", total: "12" },
  );

  mocks.keywordFirstSeenCount.mockResolvedValue({ count: "9" });
  mocks.pageFirstSeenCount.mockResolvedValue({ count: "6" });

  mocks.gscDailyQueryClicksTotal.mockResolvedValue({ clicks: 85 });
  mocks.unassignedDailySumByDateRange.mockResolvedValue({
    clicks: 15,
    impressions: 150,
  });

  mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue([
    {
      query: "Best Widgets",
      clicks: 85,
      impressions: 700,
      position: 2.345,
      recentWeightedPositionTotal: 200,
      recentWeightTotal: 100,
      previousWeightedPositionTotal: 350,
      previousWeightTotal: 100,
    },
  ]);

  mocks.keywordListByNormalizedQueries.mockResolvedValue([
    makeKeywordRow(1, "Best Widgets", "best widgets"),
    makeKeywordRow(
      0,
      UNASSIGNED_KEYWORD_QUERY,
      UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    ),
  ]);

  mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([
    {
      pageId: 1,
      pageUrl: "https://example.com/widgets",
      clicks: 80,
      impressions: 600,
      position: 2.5,
      recentWeightedPositionTotal: 250,
      recentWeightTotal: 100,
      previousWeightedPositionTotal: 300,
      previousWeightTotal: 100,
    },
    {
      pageId: null,
      pageUrl: "https://example.com/orphan",
      clicks: 20,
      impressions: 100,
      position: 5.0,
      recentWeightedPositionTotal: 500,
      recentWeightTotal: 100,
      previousWeightedPositionTotal: 500,
      previousWeightTotal: 100,
    },
  ]);

  mocks.pageListByProjectId.mockResolvedValue([
    makePageRow(1, "https://example.com/widgets", "Widgets"),
  ]);
}

describe("getProjectOverview wave collapse & COUNT(*) deduplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wireStandardFixture();
  });

  it("derives current newKeywordReach/newPageReach from daily series, skips 2 redundant COUNT(*) queries, and preserves DTO + callbacks", async () => {
    const events: string[] = [];
    let capturedTotals: {
      current: ProjectPerformanceKpiTotals;
      previous: ProjectPerformanceKpiTotals;
    } | null = null;
    let capturedContext: ProjectOverviewContext | null = null;

    const overview = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
      (current, previous) => {
        events.push("onTotals");
        capturedTotals = { current, previous };
      },
      (context) => {
        events.push("onContext");
        capturedContext = context;
      },
    );

    // Zero calls to firstSeenCount for the current period; exactly 1 each for previous period.
    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledTimes(1);
    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledWith(
      PROJECT_ID,
      PREV_START,
      PREV_END,
    );
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledTimes(1);
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledWith(
      PROJECT_ID,
      PREV_START,
      PREV_END,
    );

    // Current new totals = sum of daily series (4 + 7 + 2 = 13 keywords; 1 + 3 = 4 pages).
    // Deltas compare against previous firstSeenCount (13 - 9 = 4; 4 - 6 = -2).
    expect(overview.newKeywordsTotal).toBe(13);
    expect(overview.newKeywordsDelta).toBe(4);
    expect(overview.newPagesTotal).toBe(4);
    expect(overview.newPagesDelta).toBe(-2);

    // All other KPI, reach, trend, topQueries, topPages, and unattributed fields match.
    expect(overview).toMatchObject({
      projectCuid: PROJECT_CUID,
      startDate: FILTERS.startDate,
      endDate: FILTERS.endDate,
      compare: FILTERS.compare,
      totalClicks: 100,
      queryClicks: 85,
      anonymizedQueryClicks: 15,
      unattributedPageClicks: 20,
      totalImpressions: 1000,
      avgCtr: 0.1,
      avgPosition: 3.1,
      keywordsTotal: 45,
      keywordsDelta: 5,
      pagesTotal: 15,
      pagesDelta: 3,
      keywordsTop1Total: 3,
      keywordsTop1Delta: 1,
      keywordsTop3Total: 8,
      keywordsTop3Delta: 2,
      keywordsTop10Total: 20,
      keywordsTop10Delta: 3,
      pagesTop10Total: 7,
      pagesTop10Delta: 2,
    });

    expect(overview.trend).toEqual([
      {
        date: "2026-04-01",
        clicks: 60,
        impressions: 600,
        ctr: 0.1,
        position: 2.5,
        keywordsTop1: 2,
        keywordsTop3: 5,
        keywordsTop10: 11,
        pagesTop10: 4,
        newKeywords: 4,
        newPages: 1,
      },
      {
        date: "2026-04-02",
        clicks: 40,
        impressions: 400,
        ctr: 0.1,
        position: 4,
        keywordsTop1: 3,
        keywordsTop3: 6,
        keywordsTop10: 12,
        pagesTop10: 5,
        newKeywords: 7,
        newPages: 0,
      },
    ]);

    expect(overview.topQueries).toEqual([
      expect.objectContaining({
        id: "kq_1",
        query: "Best Widgets",
        clicks: 85,
        change: 1.5,
      }),
      expect.objectContaining({
        id: "kq_0",
        query: UNASSIGNED_KEYWORD_QUERY,
        clicks: 15,
        isSynthetic: true,
      }),
    ]);

    expect(overview.topPages).toEqual([
      expect.objectContaining({
        id: "page_1",
        url: "https://example.com/widgets",
        clicks: 80,
      }),
    ]);

    // Both callbacks fired in order before return with exact values.
    expect(events).toEqual(["onTotals", "onContext"]);
    expect(capturedTotals).toEqual({
      current: {
        totalClicks: 100,
        totalImpressions: 1000,
        avgCtr: 0.1,
        avgPosition: 3.1,
      },
      previous: {
        totalClicks: 80,
        totalImpressions: 1000,
        avgCtr: 0.08,
        avgPosition: 4,
      },
    });
    expect(capturedContext).toEqual({
      propertyIds: [10],
      pageIdentityRows: [expect.objectContaining({ id: 1, cuid: "page_1" })],
      keywordQueryRows: [
        expect.objectContaining({ id: 1, normalizedQuery: "best widgets" }),
        expect.objectContaining({
          id: 0,
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        }),
      ],
      lookedUpNormalizedQueries: [
        "best widgets",
        UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
      ],
    });
  });

  it("handles empty ranges / zero rows and zero-property projects cleanly", async () => {
    mocks.gscDailyAggregateChunked.mockResolvedValue([]);
    mocks.gscDailyQueryRankingDailyCounts.mockResolvedValue([]);
    mocks.gscDailyPageRankingDailyCounts.mockResolvedValue([]);
    mocks.keywordFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.pageFirstSeenDailyCounts.mockResolvedValue([]);
    mocks.gscDailyQueryKeywordReachCounts.mockResolvedValue(undefined);
    mocks.gscDailyPageReachCounts.mockResolvedValue(undefined);
    mocks.keywordFirstSeenCount.mockResolvedValue(undefined);
    mocks.pageFirstSeenCount.mockResolvedValue(undefined);
    mocks.gscDailyQueryClicksTotal.mockResolvedValue(undefined);
    mocks.unassignedDailySumByDateRange.mockResolvedValue(undefined);
    mocks.gscDailyQueryTopQueriesByDateRange.mockResolvedValue([]);
    mocks.keywordListByNormalizedQueries.mockResolvedValue([]);
    mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([]);
    mocks.pageListByProjectId.mockResolvedValue([]);

    const emptyData = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );
    expect(emptyData).toMatchObject({
      totalClicks: 0,
      queryClicks: 0,
      anonymizedQueryClicks: 0,
      unattributedPageClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      newKeywordsTotal: 0,
      newKeywordsDelta: 0,
      newPagesTotal: 0,
      newPagesDelta: 0,
      trend: [],
      topQueries: [],
      topPages: [],
    });
    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledTimes(1);
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledTimes(1);

    // Zero properties short-circuits after findByProjectIds.
    vi.clearAllMocks();
    wireStandardFixture();
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([]);
    const onTotals = vi.fn();
    const onContext = vi.fn();

    const noProps = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
      onTotals,
      onContext,
    );
    expect(noProps).toMatchObject({
      totalClicks: 0,
      newKeywordsTotal: 0,
      newPagesTotal: 0,
      trend: [],
      topQueries: [],
      topPages: [],
    });
    expect(onTotals).not.toHaveBeenCalled();
    expect(onContext).toHaveBeenCalledWith({
      propertyIds: [],
      pageIdentityRows: null,
      keywordQueryRows: [],
      lookedUpNormalizedQueries: [],
    });
    expect(mocks.gscDailyAggregateChunked).not.toHaveBeenCalled();
    expect(mocks.keywordFirstSeenDailyCounts).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
  });

  it("collapses 18 sequential DB waves to 8 while enforcing <=2 concurrent hypertables (incl. unassigned_keyword_daily) and <=4 total", async () => {
    type QueryPool = "gate" | "hypertable" | "standard";
    type PendingCall = {
      name: string;
      pool: QueryPool;
      release: () => void;
    };

    const pending: PendingCall[] = [];
    let inFlightHypertable = 0;
    let inFlightStandard = 0;
    let inFlightTotal = 0;
    let maxHypertable = 0;
    let maxStandard = 0;
    let maxTotal = 0;
    let totalQueries = 0;
    let unassignedObservedWithHypertable = false;
    const waves: Array<Array<{ name: string; pool: QueryPool }>> = [];

    const instrument = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
      name: string,
      pool: QueryPool,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation((...args: Parameters<T>) => {
        totalQueries += 1;
        inFlightTotal += 1;
        if (pool === "hypertable") inFlightHypertable += 1;
        if (pool === "standard") inFlightStandard += 1;
        maxTotal = Math.max(maxTotal, inFlightTotal);
        maxHypertable = Math.max(maxHypertable, inFlightHypertable);
        maxStandard = Math.max(maxStandard, inFlightStandard);

        if (name === "unassignedSumByDateRange" && inFlightHypertable > 2) {
          unassignedObservedWithHypertable = true;
        }

        return new Promise((resolve, reject) => {
          pending.push({
            name,
            pool,
            release: () => {
              Promise.resolve()
                .then(() => impl(...args))
                .then(
                  (value) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    if (pool === "standard") inFlightStandard -= 1;
                    resolve(value);
                  },
                  (err) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    if (pool === "standard") inFlightStandard -= 1;
                    reject(err);
                  },
                );
            },
          });
        });
      });
    };

    // Instrument every single DB repository/service call in getProjectOverview:
    // 2 gate queries
    instrument(mocks.requireProjectAccess, "requireProjectAccess", "gate");
    instrument(
      mocks.gscPropertyFindByProjectIds,
      "gscPropertyFindByProjectIds",
      "gate",
    );
    // 12 hypertable queries (including unassigned_keyword_daily!)
    instrument(
      mocks.gscDailyAggregateChunked,
      "dailyAggregateByDateRangeChunked",
      "hypertable",
    );
    instrument(
      mocks.gscDailyQueryRankingDailyCounts,
      "rankingKeywordDailyCounts",
      "hypertable",
    );
    instrument(
      mocks.gscDailyPageRankingDailyCounts,
      "rankingPageDailyCounts",
      "hypertable",
    );
    instrument(
      mocks.gscDailyQueryKeywordReachCounts,
      "keywordReachCounts",
      "hypertable",
    );
    instrument(mocks.gscDailyPageReachCounts, "pageReachCounts", "hypertable");
    instrument(
      mocks.gscDailyQueryClicksTotal,
      "queryClicksTotal",
      "hypertable",
    );
    instrument(
      mocks.unassignedDailySumByDateRange,
      "unassignedSumByDateRange",
      "hypertable",
    );
    instrument(
      mocks.gscDailyQueryTopQueriesByDateRange,
      "topQueriesByDateRange",
      "hypertable",
    );
    instrument(
      mocks.gscDailyPageAggregatedByDateRange,
      "aggregatedPagesByDateRange",
      "hypertable",
    );
    // 6 standard (non-hypertable) queries
    instrument(
      mocks.keywordFirstSeenDailyCounts,
      "keywordFirstSeenDailyCounts",
      "standard",
    );
    instrument(
      mocks.pageFirstSeenDailyCounts,
      "pageFirstSeenDailyCounts",
      "standard",
    );
    instrument(
      mocks.keywordFirstSeenCount,
      "keywordFirstSeenCount",
      "standard",
    );
    instrument(mocks.pageFirstSeenCount, "pageFirstSeenCount", "standard");
    instrument(mocks.pageListByProjectId, "pageListByProjectId", "standard");
    instrument(
      mocks.keywordListByNormalizedQueries,
      "keywordListByNormalizedQueries",
      "standard",
    );

    const overviewPromise = getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };

    let finished = false;
    void overviewPromise.finally(() => {
      finished = true;
    });

    // Step wave-by-wave: release all currently in-flight queries together.
    while (!finished) {
      await flushMicrotasks();
      if (pending.length === 0) break;
      const batch = pending.splice(0, pending.length);
      waves.push(batch.map(({ name, pool }) => ({ name, pool })));
      for (const item of batch) {
        item.release();
      }
    }

    const overview = await overviewPromise;
    expect(overview.newKeywordsTotal).toBe(13);
    expect(overview.newPagesTotal).toBe(4);

    // Total queries: 2 gate + 12 hypertable + 6 standard = 20 (down from 22).
    expect(totalQueries).toBe(20);
    // Wave count: 2 gate waves + 6 parallel waves = 8 (down from 18).
    expect(waves).toHaveLength(8);
    // Strict concurrency ceilings:
    expect(maxHypertable).toBe(2);
    expect(maxStandard).toBe(2);
    expect(maxTotal).toBe(4);
    expect(unassignedObservedWithHypertable).toBe(false);

    // Verify every wave obeys <=2 hypertable and <=4 total.
    for (const wave of waves) {
      const hypertableCount = wave.filter(
        (q) => q.pool === "hypertable",
      ).length;
      const standardCount = wave.filter((q) => q.pool === "standard").length;
      expect(hypertableCount).toBeLessThanOrEqual(2);
      expect(standardCount).toBeLessThanOrEqual(2);
      expect(wave.length).toBeLessThanOrEqual(4);
    }

    // Confirm unassigned_keyword_daily was actually scheduled and ran inside the hypertable waves.
    expect(
      waves.some((wave) =>
        wave.some(
          (q) =>
            q.name === "unassignedSumByDateRange" && q.pool === "hypertable",
        ),
      ),
    ).toBe(true);
    expect(mocks.unassignedDailySumByDateRange).toHaveBeenCalledWith(
      [10],
      FILTERS.startDate,
      FILTERS.endDate,
      UNASSIGNED_KEYWORD_COUNTRY_ALL,
    );
  });

  it("maintains <=2 hypertable and <=4 total concurrency under skewed completion order", async () => {
    let inFlightHypertable = 0;
    let inFlightTotal = 0;
    let maxHypertable = 0;
    let maxTotal = 0;

    const wrapDelayed = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
      isHypertable: boolean,
      delayMs: number,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation(async (...args: Parameters<T>) => {
        inFlightTotal += 1;
        if (isHypertable) inFlightHypertable += 1;
        maxTotal = Math.max(maxTotal, inFlightTotal);
        maxHypertable = Math.max(maxHypertable, inFlightHypertable);
        try {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          return await impl(...args);
        } finally {
          inFlightTotal -= 1;
          if (isHypertable) inFlightHypertable -= 1;
        }
      });
    };

    // Intentionally skew latencies: slow topQueries & slow standard queries
    // vs fast reach queries and slow unassigned_keyword_daily.
    wrapDelayed(mocks.gscDailyAggregateChunked, true, 3);
    wrapDelayed(mocks.gscDailyQueryTopQueriesByDateRange, true, 12);
    wrapDelayed(mocks.gscDailyQueryRankingDailyCounts, true, 2);
    wrapDelayed(mocks.gscDailyPageRankingDailyCounts, true, 4);
    wrapDelayed(mocks.gscDailyQueryKeywordReachCounts, true, 1);
    wrapDelayed(mocks.gscDailyPageReachCounts, true, 2);
    wrapDelayed(mocks.gscDailyQueryClicksTotal, true, 1);
    wrapDelayed(mocks.unassignedDailySumByDateRange, true, 10);
    wrapDelayed(mocks.gscDailyPageAggregatedByDateRange, true, 2);

    wrapDelayed(mocks.keywordFirstSeenDailyCounts, false, 15);
    wrapDelayed(mocks.pageFirstSeenDailyCounts, false, 8);
    wrapDelayed(mocks.keywordFirstSeenCount, false, 6);
    wrapDelayed(mocks.pageFirstSeenCount, false, 4);
    wrapDelayed(mocks.pageListByProjectId, false, 9);
    wrapDelayed(mocks.keywordListByNormalizedQueries, false, 5);

    const overview = await getProjectOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    expect(overview.newKeywordsTotal).toBe(13);
    expect(overview.newPagesTotal).toBe(4);
    expect(maxHypertable).toBeLessThanOrEqual(2);
    expect(maxTotal).toBeLessThanOrEqual(4);
  });
});

describe("fetchReachTotals standalone and precomputed modes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wireStandardFixture();
  });

  it("keeps backwards-compatible 8-query bounded concurrency=2 when called without options", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const track = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation(async (...args: Parameters<T>) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          await new Promise((resolve) => setTimeout(resolve, 2));
          return await impl(...args);
        } finally {
          inFlight -= 1;
        }
      });
    };

    track(mocks.gscDailyQueryKeywordReachCounts);
    track(mocks.gscDailyPageReachCounts);
    track(mocks.keywordFirstSeenCount);
    track(mocks.pageFirstSeenCount);

    const result = await fetchReachTotals(
      [10],
      PROJECT_ID,
      "all",
      { startDate: FILTERS.startDate, endDate: FILTERS.endDate },
      { startDate: PREV_START, endDate: PREV_END },
    );

    expect(maxInFlight).toBe(2);
    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledTimes(2);
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledTimes(2);
    expect(result.currentRankingTotals.newKeywords).toBe("9");
    expect(result.currentRankingTotals.newPages).toBe("6");
  });

  it("skips current-period firstSeenCount calls when static precomputedCurrentNew is passed", async () => {
    const result = await fetchReachTotals(
      [10],
      PROJECT_ID,
      "all",
      { startDate: FILTERS.startDate, endDate: FILTERS.endDate },
      { startDate: PREV_START, endDate: PREV_END },
      {
        precomputedCurrentNew: { keywords: 21, pages: 8 },
      },
    );

    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledTimes(1);
    expect(mocks.keywordFirstSeenCount).toHaveBeenCalledWith(
      PROJECT_ID,
      PREV_START,
      PREV_END,
    );
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledTimes(1);
    expect(mocks.pageFirstSeenCount).toHaveBeenCalledWith(
      PROJECT_ID,
      PREV_START,
      PREV_END,
    );
    expect(result.currentRankingTotals.newKeywords).toBe(21);
    expect(result.currentRankingTotals.newPages).toBe(8);
    expect(result.previousRankingTotals.newKeywords).toBe("9");
    expect(result.previousRankingTotals.newPages).toBe("6");
  });
});

describe("createConcurrencyLimiter", () => {
  it("enforces FIFO execution, caps peak concurrency, and recovers from sync throws and rejections", async () => {
    const limiter = createConcurrencyLimiter(2);
    const started: string[] = [];
    let active = 0;
    let maxActive = 0;

    const run = (label: string, mode: "ok" | "reject" | "throw") =>
      limiter(() => {
        started.push(label);
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (mode === "throw") {
          active -= 1;
          throw new Error(`sync:${label}`);
        }
        return new Promise<string>((resolve, reject) => {
          setTimeout(() => {
            active -= 1;
            if (mode === "reject") reject(new Error(`async:${label}`));
            else resolve(label);
          }, 2);
        });
      });

    const settled = await Promise.allSettled([
      run("a", "ok"),
      run("b", "throw"),
      run("c", "reject"),
      run("d", "ok"),
      run("e", "ok"),
    ]);

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(started).toEqual(["a", "b", "c", "d", "e"]);
    expect(settled.map((r) => r.status)).toEqual([
      "fulfilled",
      "rejected",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
  });

  it("clamps non-finite or <1 limits to 1", async () => {
    const limiter = createConcurrencyLimiter(Number.NaN);
    let active = 0;
    let maxActive = 0;

    await Promise.all(
      [1, 2, 3].map((n) =>
        limiter(async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          await new Promise((resolve) => setTimeout(resolve, 2));
          active -= 1;
          return n;
        }),
      ),
    );

    expect(maxActive).toBe(1);
  });
});
