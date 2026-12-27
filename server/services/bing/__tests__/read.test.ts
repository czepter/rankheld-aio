import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ListFilters } from "#server/services/bing/read";

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_bing_read";
const SITE_ID = 99;
const USER_ID = "user_bing_1";

const FILTERS: ListFilters = {
  startDate: "2026-04-01",
  endDate: "2026-04-28",
  country: "all",
  compare: "previous",
  brand: "all",
};

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  bingSiteFindByProjectIdWithConnection: vi.fn(),
  trafficRange: vi.fn(),
  crawlLatest: vi.fn(),
  linkLatestCapturedOn: vi.fn(),
  linkTotalsSeries: vi.fn(),
  queryListPeriods: vi.fn(),
  queryTotals: vi.fn(),
  queryListAggregated: vi.fn(),
  queryImpressionPositionsByQueries: vi.fn(),
  queryFirstSeenPeriods: vi.fn(),
  queryCoverage: vi.fn(),
  pageListAggregated: vi.fn(),
  pageImpressionPositionsByUrls: vi.fn(),
  pageFirstSeenPeriods: vi.fn(),
  pageCoverage: vi.fn(),
  pageListByProjectId: vi.fn(),
  loadBrandSpec: vi.fn(),
}));

vi.mock("#server/db", () => ({
  db: {},
}));
vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/infra/redis", () => ({
  getRedis: vi.fn(),
}));
vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/bing-site.repo", () => ({
  findByProjectIdWithConnection: mocks.bingSiteFindByProjectIdWithConnection,
}));
vi.mock("#server/repositories/bing-traffic-daily.repo", () => ({
  range: mocks.trafficRange,
}));
vi.mock("#server/repositories/bing-crawl-daily.repo", () => ({
  latest: mocks.crawlLatest,
  range: vi.fn(),
}));
vi.mock("#server/repositories/bing-crawl-issue.repo", () => ({
  latestCapturedOn: vi.fn(),
  countsByCode: vi.fn(),
  dailyCounts: vi.fn(),
  latestSnapshot: vi.fn(),
}));
vi.mock("#server/repositories/bing-link-count.repo", () => ({
  latestCapturedOn: mocks.linkLatestCapturedOn,
  totalsSeries: mocks.linkTotalsSeries,
  latestSnapshot: vi.fn(),
}));
vi.mock("#server/repositories/bing-query-weekly.repo", () => ({
  listPeriods: mocks.queryListPeriods,
  totals: mocks.queryTotals,
  listAggregated: mocks.queryListAggregated,
  impressionPositionsByQueries: mocks.queryImpressionPositionsByQueries,
  firstSeenPeriods: mocks.queryFirstSeenPeriods,
  coverage: mocks.queryCoverage,
  findQuery: vi.fn(),
}));
vi.mock("#server/repositories/bing-page-weekly.repo", () => ({
  listAggregated: mocks.pageListAggregated,
  impressionPositionsByUrls: mocks.pageImpressionPositionsByUrls,
  firstSeenPeriods: mocks.pageFirstSeenPeriods,
  coverage: mocks.pageCoverage,
  findPage: vi.fn(),
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
}));
vi.mock("#server/services/gsc/brand", () => ({
  loadBrandSpec: mocks.loadBrandSpec,
}));
vi.mock("#server/services/groups/keyword-group-shared", () => ({
  loadKeywordGroupsWithRules: vi.fn(),
  loadKeywordQueryCandidates: vi.fn(),
  matchGroupQueries: vi.fn(),
}));
vi.mock("#server/services/groups/page-group-metrics", () => ({
  loadPageGroupsWithRules: vi.fn(),
}));
vi.mock("#server/services/bing/token", () => ({
  createBingTransportForConnection: vi.fn(),
}));
vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: vi.fn(),
}));

const { getBingOverview, listBingQueries, listBingPages } =
  await import("#server/services/bing/read");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeQueryRow(
  query: string,
  overrides: Partial<{
    clicks: number;
    impressions: number;
    impressionPosition: number | null;
    clickPosition: number | null;
    firstPeriod: string;
    lastPeriod: string;
  }> = {},
) {
  return {
    query,
    clicks: 20,
    impressions: 400,
    impressionPosition: 5.4,
    clickPosition: 3.1,
    firstPeriod: "2026-04-05",
    lastPeriod: "2026-04-19",
    ...overrides,
  };
}

function makePageRow(
  pageUrl: string,
  overrides: Partial<{
    pageId: number | null;
    clicks: number;
    impressions: number;
    impressionPosition: number | null;
    clickPosition: number | null;
    firstPeriod: string;
    lastPeriod: string;
  }> = {},
) {
  return {
    pageUrl,
    pageId: null,
    clicks: 15,
    impressions: 300,
    impressionPosition: 6.2,
    clickPosition: 2.5,
    firstPeriod: "2026-04-05",
    lastPeriod: "2026-04-19",
    ...overrides,
  };
}

describe("bing read scoped comparison positions", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
    });
    mocks.bingSiteFindByProjectIdWithConnection.mockResolvedValue({
      site: {
        id: SITE_ID,
        projectId: PROJECT_ID,
        siteUrl: "https://example.com/",
        status: "active",
      },
      connection: {
        id: 7,
        status: "active",
      },
    });
    mocks.trafficRange.mockResolvedValue([
      { date: "2026-04-01", clicks: 50, impressions: 1000 },
    ]);
    mocks.crawlLatest.mockResolvedValue(null);
    mocks.linkLatestCapturedOn.mockResolvedValue(null);
    mocks.linkTotalsSeries.mockResolvedValue([]);
    mocks.queryListPeriods.mockResolvedValue(["2026-04-05", "2026-04-12"]);
    mocks.queryTotals.mockResolvedValue({
      clicks: 50,
      impressions: 1000,
      impressionPosition: 4.5,
      clickPosition: 2.2,
      distinctKeys: 2,
    });
    mocks.queryListAggregated.mockResolvedValue({ rows: [], total: 0 });
    mocks.queryImpressionPositionsByQueries.mockResolvedValue(new Map());
    mocks.queryFirstSeenPeriods.mockResolvedValue(new Map());
    mocks.queryCoverage.mockResolvedValue({
      firstPeriod: "2026-01-01",
      lastPeriod: "2026-04-19",
    });
    mocks.pageListAggregated.mockResolvedValue({ rows: [], total: 0 });
    mocks.pageImpressionPositionsByUrls.mockResolvedValue(new Map());
    mocks.pageFirstSeenPeriods.mockResolvedValue(new Map());
    mocks.pageCoverage.mockResolvedValue({
      firstPeriod: "2026-01-01",
      lastPeriod: "2026-04-19",
    });
    mocks.pageListByProjectId.mockResolvedValue([
      {
        id: 501,
        cuid: "page_long_tail",
        url: "https://example.com/long-tail-guide",
        title: "Long Tail Guide",
        canonicalUrl: null,
        statusCode: 200,
      },
    ]);
  });

  describe("getBingOverview", () => {
    it("computes exact change via single scoped IN queries, including items outside comparison top 5,000", async () => {
      mocks.queryListAggregated.mockResolvedValue({
        rows: [
          makeQueryRow("top query", { impressionPosition: 3.2 }),
          makeQueryRow("long tail ranked 6500 in compare", {
            impressions: 120,
            impressionPosition: 8.5,
          }),
          makeQueryRow("brand new query", { impressionPosition: 11.0 }),
        ],
        total: 3,
      });
      mocks.pageListAggregated.mockResolvedValue({
        rows: [
          makePageRow("https://example.com/home", { impressionPosition: 2.4 }),
          makePageRow("https://example.com/long-tail-guide", {
            pageId: 501,
            impressions: 90,
            impressionPosition: 9.1,
          }),
          makePageRow("https://example.com/new-page", {
            impressionPosition: 14.0,
          }),
        ],
        total: 3,
      });

      // Scoped repo lookups return positions regardless of comparison-window rank
      // (previous 5,000-row scan would have dropped items ranked > 5,000 to change: null).
      mocks.queryImpressionPositionsByQueries.mockResolvedValue(
        new Map([
          ["top query", 5.0],
          ["long tail ranked 6500 in compare", 14.2],
        ]),
      );
      mocks.pageImpressionPositionsByUrls.mockResolvedValue(
        new Map([
          ["https://example.com/home", 1.9],
          ["https://example.com/long-tail-guide", 16.6],
        ]),
      );

      const response = await getBingOverview(USER_ID, PROJECT_CUID, FILTERS);

      expect(response.connected).toBe(true);
      if (!response.connected) return;

      expect(
        response.topQueries.map((row) => ({
          query: row.query,
          position: row.position,
          change: row.change,
        })),
      ).toEqual([
        { query: "top query", position: 3.2, change: 1.8 },
        {
          query: "long tail ranked 6500 in compare",
          position: 8.5,
          change: 5.7,
        },
        { query: "brand new query", position: 11, change: null },
      ]);

      expect(
        response.topPages.map((row) => ({
          url: row.url,
          pageId: row.pageId,
          position: row.position,
          change: row.change,
        })),
      ).toEqual([
        {
          url: "https://example.com/home",
          pageId: null,
          position: 2.4,
          change: -0.5,
        },
        {
          url: "https://example.com/long-tail-guide",
          pageId: "page_long_tail",
          position: 9.1,
          change: 7.5,
        },
        {
          url: "https://example.com/new-page",
          pageId: null,
          position: 14,
          change: null,
        },
      ]);

      // Exactly 1 listAggregated per dimension (current top-10 only; never paginated compare scan)
      expect(mocks.queryListAggregated).toHaveBeenCalledTimes(1);
      expect(mocks.pageListAggregated).toHaveBeenCalledTimes(1);

      // Exactly 1 scoped IN query per dimension with only the top-10 keys and compare bounds
      expect(mocks.queryImpressionPositionsByQueries).toHaveBeenCalledTimes(1);
      expect(mocks.queryImpressionPositionsByQueries).toHaveBeenCalledWith(
        SITE_ID,
        "2026-03-04",
        "2026-03-25",
        ["top query", "long tail ranked 6500 in compare", "brand new query"],
      );
      expect(mocks.pageImpressionPositionsByUrls).toHaveBeenCalledTimes(1);
      expect(mocks.pageImpressionPositionsByUrls).toHaveBeenCalledWith(
        SITE_ID,
        "2026-03-04",
        "2026-03-25",
        [
          "https://example.com/home",
          "https://example.com/long-tail-guide",
          "https://example.com/new-page",
        ],
      );
    });

    it("folds weeklyNow and weeklyBefore totals into Wave 1 alongside traffic, weeks, crawl, and links", async () => {
      const trafficNow =
        deferred<{ date: string; clicks: number; impressions: number }[]>();
      const trafficBefore =
        deferred<{ date: string; clicks: number; impressions: number }[]>();
      const periods = deferred<string[]>();
      const crawl = deferred<null>();
      const linkDay = deferred<null>();
      const weeklyNow = deferred<{
        clicks: number;
        impressions: number;
        impressionPosition: number | null;
        clickPosition: number | null;
        distinctKeys: number;
      }>();
      const weeklyBefore = deferred<{
        clicks: number;
        impressions: number;
        impressionPosition: number | null;
        clickPosition: number | null;
        distinctKeys: number;
      }>();

      mocks.trafficRange
        .mockReturnValueOnce(trafficNow.promise)
        .mockReturnValueOnce(trafficBefore.promise);
      mocks.queryListPeriods.mockReturnValueOnce(periods.promise);
      mocks.crawlLatest.mockReturnValueOnce(crawl.promise);
      mocks.linkLatestCapturedOn.mockReturnValueOnce(linkDay.promise);
      mocks.queryTotals
        .mockReturnValueOnce(weeklyNow.promise)
        .mockReturnValueOnce(weeklyBefore.promise);

      const pending = getBingOverview(USER_ID, PROJECT_CUID, FILTERS);

      // Flush loadContext microtasks so Wave 1 launches.
      await new Promise((resolve) => setImmediate(resolve));

      // Both totals() calls must already be in-flight in Wave 1 before any Wave 1 promise settles.
      expect(mocks.trafficRange).toHaveBeenCalledTimes(2);
      expect(mocks.queryListPeriods).toHaveBeenCalledTimes(1);
      expect(mocks.crawlLatest).toHaveBeenCalledTimes(1);
      expect(mocks.linkLatestCapturedOn).toHaveBeenCalledTimes(1);
      expect(mocks.queryTotals).toHaveBeenCalledTimes(2);
      expect(mocks.queryTotals).toHaveBeenNthCalledWith(
        1,
        SITE_ID,
        "2026-04-01",
        "2026-04-22",
      );
      expect(mocks.queryTotals).toHaveBeenNthCalledWith(
        2,
        SITE_ID,
        "2026-03-04",
        "2026-03-25",
      );
      // Wave 2 has not started yet while Wave 1 is pending.
      expect(mocks.queryListAggregated).not.toHaveBeenCalled();

      trafficNow.resolve([
        { date: "2026-04-01", clicks: 100, impressions: 1000 },
      ]);
      trafficBefore.resolve([
        { date: "2026-03-04", clicks: 80, impressions: 1000 },
      ]);
      periods.resolve(["2026-04-05"]);
      crawl.resolve(null);
      linkDay.resolve(null);
      weeklyNow.resolve({
        clicks: 100,
        impressions: 1000,
        impressionPosition: 4.0,
        clickPosition: 2.0,
        distinctKeys: 10,
      });
      weeklyBefore.resolve({
        clicks: 80,
        impressions: 1000,
        impressionPosition: 5.5,
        clickPosition: 2.5,
        distinctKeys: 10,
      });

      const response = await pending;
      expect(response.connected).toBe(true);
      if (!response.connected) return;
      expect(response.avgPosition).toBe(4);
      expect(response.positionDelta).toBe(-1.5);
    });

    it("short-circuits comparison lookups with 0 queries when top lists are empty", async () => {
      mocks.queryListAggregated.mockResolvedValue({ rows: [], total: 0 });
      mocks.pageListAggregated.mockResolvedValue({ rows: [], total: 0 });

      const response = await getBingOverview(USER_ID, PROJECT_CUID, FILTERS);

      expect(response.connected).toBe(true);
      expect(mocks.queryImpressionPositionsByQueries).not.toHaveBeenCalled();
      expect(mocks.pageImpressionPositionsByUrls).not.toHaveBeenCalled();
    });
  });

  describe("listBingQueries", () => {
    it("uses a single scoped IN query for the current page and computes true change for items outside top 5,000", async () => {
      mocks.queryListAggregated.mockResolvedValue({
        rows: [
          makeQueryRow("primary term", { impressionPosition: 4.1 }),
          makeQueryRow("rank 7200 in previous window", {
            impressions: 5,
            impressionPosition: 19.3,
          }),
          makeQueryRow("unseen before", { impressionPosition: 12.0 }),
        ],
        total: 8500,
      });
      mocks.queryImpressionPositionsByQueries.mockResolvedValue(
        new Map([
          ["primary term", 6.6],
          ["rank 7200 in previous window", 27.8],
        ]),
      );

      const response = await listBingQueries(USER_ID, PROJECT_CUID, FILTERS, {
        limit: 100,
        offset: 0,
      });

      expect(response.connected).toBe(true);
      if (!response.connected) return;

      expect(
        response.queries.map((row) => ({
          query: row.query,
          change: row.change,
        })),
      ).toEqual([
        { query: "primary term", change: 2.5 },
        { query: "rank 7200 in previous window", change: 8.5 },
        { query: "unseen before", change: null },
      ]);
      expect(response.total).toBe(8500);

      // Only 1 listAggregated call for current page; 0 paginated scans for comparison.
      expect(mocks.queryListAggregated).toHaveBeenCalledTimes(1);
      expect(mocks.queryImpressionPositionsByQueries).toHaveBeenCalledTimes(1);
      expect(mocks.queryImpressionPositionsByQueries).toHaveBeenCalledWith(
        SITE_ID,
        "2026-03-04",
        "2026-03-25",
        ["primary term", "rank 7200 in previous window", "unseen before"],
      );
    });

    it("short-circuits comparison lookup with 0 queries when the page is empty", async () => {
      mocks.queryListAggregated.mockResolvedValue({ rows: [], total: 0 });

      const response = await listBingQueries(USER_ID, PROJECT_CUID, FILTERS);

      expect(response.connected).toBe(true);
      if (!response.connected) return;
      expect(response.queries).toEqual([]);
      expect(mocks.queryImpressionPositionsByQueries).not.toHaveBeenCalled();
    });
  });

  describe("listBingPages", () => {
    it("uses a single scoped IN query for the current page and computes true change for URLs outside top 5,000", async () => {
      mocks.pageListAggregated.mockResolvedValue({
        rows: [
          makePageRow("https://example.com/", { impressionPosition: 2.0 }),
          makePageRow("https://example.com/long-tail-guide", {
            pageId: 501,
            impressions: 3,
            impressionPosition: 22.4,
          }),
          makePageRow("https://example.com/brand-new", {
            impressionPosition: 15.0,
          }),
        ],
        total: 6200,
      });
      mocks.pageImpressionPositionsByUrls.mockResolvedValue(
        new Map([
          ["https://example.com/", 3.5],
          ["https://example.com/long-tail-guide", 31.9],
        ]),
      );

      const response = await listBingPages(USER_ID, PROJECT_CUID, FILTERS, {
        limit: 100,
        offset: 0,
      });

      expect(response.connected).toBe(true);
      if (!response.connected) return;

      expect(
        response.pages.map((row) => ({
          url: row.url,
          pageId: row.pageId,
          change: row.change,
        })),
      ).toEqual([
        { url: "https://example.com/", pageId: null, change: 1.5 },
        {
          url: "https://example.com/long-tail-guide",
          pageId: "page_long_tail",
          change: 9.5,
        },
        { url: "https://example.com/brand-new", pageId: null, change: null },
      ]);
      expect(response.total).toBe(6200);

      // Only 1 listAggregated call for current page; 0 paginated scans for comparison.
      expect(mocks.pageListAggregated).toHaveBeenCalledTimes(1);
      expect(mocks.pageImpressionPositionsByUrls).toHaveBeenCalledTimes(1);
      expect(mocks.pageImpressionPositionsByUrls).toHaveBeenCalledWith(
        SITE_ID,
        "2026-03-04",
        "2026-03-25",
        [
          "https://example.com/",
          "https://example.com/long-tail-guide",
          "https://example.com/brand-new",
        ],
      );
    });

    it("short-circuits comparison lookup with 0 queries when the page is empty", async () => {
      mocks.pageListAggregated.mockResolvedValue({ rows: [], total: 0 });

      const response = await listBingPages(USER_ID, PROJECT_CUID, FILTERS);

      expect(response.connected).toBe(true);
      if (!response.connected) return;
      expect(response.pages).toEqual([]);
      expect(mocks.pageImpressionPositionsByUrls).not.toHaveBeenCalled();
    });
  });
});
