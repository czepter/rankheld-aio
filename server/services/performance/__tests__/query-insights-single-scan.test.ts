/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandScope } from "#server/repositories/gsc-daily-query.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_insights_1";
const USER_ID = "user_1";

const FILTERS: ProjectPerformanceRequestFilters = {
  startDate: "2025-10-01", // > 90 days before endDate -> clamped to 90d lookback
  endDate: "2026-04-30",
  country: "all",
  compare: "previous",
  brand: "all",
};

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  keywordCuidsByNormalizedQueries: vi.fn(),
  resolveBrandScope: vi.fn(),
  bingSiteIdFor: vi.fn(),
  loadBingWindow: vi.fn(),
  queryPositionBucketsAndOpportunities: vi.fn(),
  queryCombinedInsightsBase: vi.fn(),
  chanceRowsBelowMean: vi.fn(),
  // Legacy multi-scan repo methods that must NOT be called anymore
  queryPositionBuckets: vi.fn(),
  queryCtrOpportunities: vi.fn(),
  chanceBucketSums: vi.fn(),
  queryTotalsForKeys: vi.fn(),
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
  cuidsByNormalizedQueries: mocks.keywordCuidsByNormalizedQueries,
}));

vi.mock("#server/services/gsc/brand", () => ({
  resolveBrandScope: mocks.resolveBrandScope,
}));

vi.mock("#server/repositories/query-insights.repo", () => ({
  queryPositionBucketsAndOpportunities:
    mocks.queryPositionBucketsAndOpportunities,
  queryCombinedInsightsBase: mocks.queryCombinedInsightsBase,
  chanceRowsBelowMean: mocks.chanceRowsBelowMean,
  queryPositionBuckets: mocks.queryPositionBuckets,
  queryCtrOpportunities: mocks.queryCtrOpportunities,
  chanceBucketSums: mocks.chanceBucketSums,
  queryTotalsForKeys: mocks.queryTotalsForKeys,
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
    };
  },
);

import {
  getProjectQueryInsights,
  OPPORTUNITY_LIMIT,
} from "#server/services/performance/query-insights";
import { getSearchPerformanceQueryInsights } from "#server/services/performance/search-performance-insights";

function createBingWindow(
  queries: Array<{
    key: string;
    clicks: number;
    impressions: number;
    impressionPosition: number | null;
  }>,
) {
  return {
    bounds: { from: "2026-02-01", to: "2026-04-26" },
    traffic: [],
    weekly: null,
    queries: new Map(
      queries.map((q) => [
        q.key,
        {
          key: q.key,
          clicks: q.clicks,
          impressions: q.impressions,
          bestPosition: q.impressionPosition,
          impressionPosition: q.impressionPosition,
        },
      ]),
    ),
    pages: new Map(),
    pageUrls: new Map(),
    queryLookupKeys: [],
    pageLookupKeys: [],
  };
}

describe("query-insights single-scan consolidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([
      { id: 10 },
      { id: 11 },
    ]);
    mocks.resolveBrandScope.mockResolvedValue(undefined);
    mocks.keywordCuidsByNormalizedQueries.mockResolvedValue(
      new Map([
        ["seo audit", "kq_seo_audit"],
        ["shared term", "kq_shared"],
        ["google weak", "kq_google_weak"],
      ]),
    );
    mocks.bingSiteIdFor.mockResolvedValue(99);
  });

  it("getProjectQueryInsights executes 1 hypertable query instead of 2 and returns identical zero-filled buckets and linked opportunities", async () => {
    const brandScope: BrandScope = {
      segment: "brand",
      spec: { terms: ["rankheld"], rules: [] },
    };
    mocks.resolveBrandScope.mockResolvedValue(brandScope);
    mocks.queryPositionBucketsAndOpportunities.mockResolvedValue({
      buckets: [
        { bucket: "top3", queries: 10, clicks: 400, impressions: 2000 },
        { bucket: "top11to20", queries: 30, clicks: 20, impressions: 1500 },
      ],
      opportunities: [
        {
          query: "SEO Audit",
          clicks: 4,
          impressions: 800,
          ctr: 0.005,
          position: 2.3,
          bucketCtr: 0.12,
        },
        {
          query: "Long Tail Unlinked",
          clicks: 1,
          impressions: 300,
          ctr: 0.0033,
          position: 6.1,
          bucketCtr: 0.04,
        },
      ],
    });

    const result = await getProjectQueryInsights(USER_ID, PROJECT_CUID, {
      ...FILTERS,
      country: "deu",
      brand: "brand",
    });

    // Single hypertable scan; legacy 2-scan calls never touched
    expect(mocks.queryPositionBucketsAndOpportunities).toHaveBeenCalledTimes(1);
    expect(mocks.queryPositionBucketsAndOpportunities).toHaveBeenCalledWith(
      [10, 11],
      "2026-01-30", // 90-day lookback clamp from 2026-04-30
      "2026-04-30",
      "deu",
      OPPORTUNITY_LIMIT,
      brandScope,
    );
    expect(mocks.queryPositionBuckets).not.toHaveBeenCalled();
    expect(mocks.queryCtrOpportunities).not.toHaveBeenCalled();

    expect(result).toEqual({
      positionBuckets: [
        { bucket: "top3", queries: 10, clicks: 400, impressions: 2000 },
        { bucket: "top4to10", queries: 0, clicks: 0, impressions: 0 },
        { bucket: "top11to20", queries: 30, clicks: 20, impressions: 1500 },
        { bucket: "top21to50", queries: 0, clicks: 0, impressions: 0 },
        { bucket: "top51plus", queries: 0, clicks: 0, impressions: 0 },
      ],
      totalQueries: 40,
      opportunities: [
        {
          id: "kq_seo_audit",
          query: "SEO Audit",
          clicks: 4,
          impressions: 800,
          ctr: 0.005,
          position: 2.3,
          bucketCtr: 0.12,
        },
        {
          id: null,
          query: "Long Tail Unlinked",
          clicks: 1,
          impressions: 300,
          ctr: 0.0033,
          position: 6.1,
          bucketCtr: 0.04,
        },
      ],
      scannedFrom: "2026-01-30",
    });
  });

  it("getSearchPerformanceQueryInsights (source='all') runs at most 2 sequential hypertable scans with peak concurrency = 1 across overlapping keys", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const callOrder: string[] = [];

    const trackScan = async <T>(name: string, value: T): Promise<T> => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      callOrder.push(`start:${name}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      callOrder.push(`end:${name}`);
      inFlight -= 1;
      return value;
    };

    // Bing knows "shared term" (pos 2, 300 imp, 3 clicks) and "bing only" (pos 6, 100 imp, 20 clicks)
    mocks.loadBingWindow.mockResolvedValue(
      createBingWindow([
        {
          key: "shared term",
          clicks: 3,
          impressions: 300,
          impressionPosition: 2,
        },
        {
          key: "bing only",
          clicks: 20,
          impressions: 100,
          impressionPosition: 6,
        },
      ]),
    );

    // Google has:
    // - "Shared Term" (pos 12, 100 imp, 2 clicks) -> overlaps Bing "shared term":
    //   leaves top11to20, combined pos = (12*100 + 2*300)/400 = 4.5 (enters top4to10!), clicks=5, imp=400, ctr=0.0125
    // - Google-only top4to10 query "google weak" (pos 5, 500 imp, 5 clicks, ctr=0.01)
    // - Google-only top4to10 strong query (pos 5, 100 imp, 30 clicks, ctr=0.30)
    //   -> chanceSums for top4to10 = { total: 0.31, count: 2 }
    //   -> merged top4to10 queries: "shared term" (0.0125) + "bing only" (0.20)
    //   -> combined mean for top4to10 = (0.31 + 0.0125 + 0.20) / 4 = 0.130625
    mocks.queryCombinedInsightsBase.mockImplementation(() =>
      trackScan("base", {
        buckets: [
          { bucket: "top4to10", queries: 2, clicks: 35, impressions: 600 },
          { bucket: "top11to20", queries: 1, clicks: 2, impressions: 100 },
        ],
        chanceSums: [{ bucket: "top4to10", total: 0.31, count: 2 }],
        overlap: [
          {
            query: "Shared Term",
            clicks: 2,
            impressions: 100,
            position: 12,
          },
        ],
      }),
    );

    mocks.chanceRowsBelowMean.mockImplementation(() =>
      trackScan("belowMean", [
        {
          query: "google weak",
          clicks: 5,
          impressions: 500,
          position: 5,
        },
      ]),
    );

    const result = await getSearchPerformanceQueryInsights(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
    );

    // Concurrency & scan count guarantees
    expect(peakInFlight).toBe(1);
    expect(callOrder).toEqual([
      "start:base",
      "end:base",
      "start:belowMean",
      "end:belowMean",
    ]);
    expect(mocks.queryCombinedInsightsBase).toHaveBeenCalledTimes(1);
    expect(mocks.chanceRowsBelowMean).toHaveBeenCalledTimes(1);
    expect(mocks.queryPositionBuckets).not.toHaveBeenCalled();
    expect(mocks.chanceBucketSums).not.toHaveBeenCalled();
    expect(mocks.queryTotalsForKeys).not.toHaveBeenCalled();

    // Verify means passed to second sequential scan
    const [, , , , passedExcludeKeys, passedMeans] =
      mocks.chanceRowsBelowMean.mock.calls[0]!;
    expect(passedExcludeKeys).toEqual(["shared term", "bing only"]);
    expect(passedMeans.top3).toBeNull();
    expect(passedMeans.top4to10).toBeCloseTo(0.130625, 6);

    // Verify merged buckets: "Shared Term" moved out of top11to20 into top4to10, "bing only" added to top4to10
    expect(result.positionBuckets).toEqual([
      { bucket: "top3", queries: 0, clicks: 0, impressions: 0 },
      { bucket: "top4to10", queries: 4, clicks: 60, impressions: 1100 },
      { bucket: "top11to20", queries: 0, clicks: 0, impressions: 0 },
      { bucket: "top21to50", queries: 0, clicks: 0, impressions: 0 },
      { bucket: "top51plus", queries: 0, clicks: 0, impressions: 0 },
    ]);
    expect(result.totalQueries).toBe(4);

    // Opportunities sorted by impressions DESC: google weak (500) before Shared Term (400); bing only (0.20 >= 0.130625) excluded
    expect(result.opportunities.map((o) => o.query)).toEqual([
      "google weak",
      "Shared Term",
    ]);
    expect(result.opportunities[0]).toMatchObject({
      id: "kq_google_weak",
      clicks: 5,
      impressions: 500,
    });
    expect(result.opportunities[1]).toMatchObject({
      id: "kq_shared",
      clicks: 5,
      impressions: 400,
      position: 4.5,
    });
  });

  it("getSearchPerformanceQueryInsights (source='all') handles empty Bing keys cleanly", async () => {
    mocks.loadBingWindow.mockResolvedValue(createBingWindow([]));
    mocks.queryCombinedInsightsBase.mockResolvedValue({
      buckets: [{ bucket: "top3", queries: 2, clicks: 105, impressions: 1000 }],
      chanceSums: [{ bucket: "top3", total: 0.21, count: 2 }],
      overlap: [],
    });
    mocks.chanceRowsBelowMean.mockResolvedValue([
      { query: "google weak", clicks: 5, impressions: 500, position: 2 },
    ]);

    const result = await getSearchPerformanceQueryInsights(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      "all",
    );

    expect(mocks.queryCombinedInsightsBase).toHaveBeenCalledWith(
      [10, 11],
      "2026-01-30",
      "2026-04-30",
      "all",
      [],
      undefined,
    );
    expect(mocks.chanceRowsBelowMean).toHaveBeenCalledWith(
      [10, 11],
      "2026-01-30",
      "2026-04-30",
      "all",
      [],
      { top3: 0.105, top4to10: null },
      OPPORTUNITY_LIMIT,
      undefined,
    );
    expect(result.totalQueries).toBe(2);
    expect(result.opportunities).toHaveLength(1);
    expect(result.opportunities[0]?.query).toBe("google weak");
  });

  it("getSearchPerformanceQueryInsights (source='all') filters Bing keys by brand scope and forwards scope to both scans", async () => {
    const brandScope: BrandScope = {
      segment: "non_brand",
      spec: { terms: ["rankheld"], rules: [] },
    };
    mocks.resolveBrandScope.mockResolvedValue(brandScope);
    mocks.loadBingWindow.mockResolvedValue(
      createBingWindow([
        {
          key: "rankheld login", // brand -> excluded under non_brand scope
          clicks: 50,
          impressions: 100,
          impressionPosition: 1,
        },
        {
          key: "seo audit", // non_brand -> kept
          clicks: 1,
          impressions: 200,
          impressionPosition: 2,
        },
      ]),
    );
    mocks.queryCombinedInsightsBase.mockResolvedValue({
      buckets: [{ bucket: "top3", queries: 1, clicks: 40, impressions: 200 }],
      chanceSums: [{ bucket: "top3", total: 0.2, count: 1 }],
      overlap: [],
    });
    mocks.chanceRowsBelowMean.mockResolvedValue([]);

    const result = await getSearchPerformanceQueryInsights(
      USER_ID,
      PROJECT_CUID,
      { ...FILTERS, brand: "non_brand" },
      "all",
    );

    // Only non-brand Bing key "seo audit" passed to both scans alongside brandScope
    expect(mocks.queryCombinedInsightsBase).toHaveBeenCalledWith(
      [10, 11],
      "2026-01-30",
      "2026-04-30",
      "all",
      ["seo audit"],
      brandScope,
    );
    expect(mocks.chanceRowsBelowMean).toHaveBeenCalledWith(
      [10, 11],
      "2026-01-30",
      "2026-04-30",
      "all",
      ["seo audit"],
      { top3: expect.closeTo(0.1025, 6), top4to10: null },
      OPPORTUNITY_LIMIT,
      brandScope,
    );

    expect(result.totalQueries).toBe(2);
    expect(result.opportunities).toHaveLength(1);
    expect(result.opportunities[0]).toMatchObject({
      id: "kq_seo_audit",
      query: "seo audit",
    });
  });
});
