import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CanonicalPageMetricRow,
  PageTrendRow,
} from "#server/repositories/page-group.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  fetchCanonicalPageGroupMetricRows,
  fetchPageGroupTrendRows,
  loadPageGroupMetricsContext,
} from "../page-group-metrics";
import { buildPageGroupSummary } from "../page-group-presentation";

const {
  listProjectGscPropertyIdsMock,
  canonicalPageMetricRowsMock,
  pageTrendRowsByPagesMock,
  listByProjectIdMock,
} = vi.hoisted(() => ({
  listProjectGscPropertyIdsMock: vi.fn(),
  canonicalPageMetricRowsMock: vi.fn(),
  pageTrendRowsByPagesMock: vi.fn(),
  listByProjectIdMock: vi.fn(),
}));

vi.mock("#server/repositories/page-group.repo", () => ({
  listProjectGscPropertyIds: listProjectGscPropertyIdsMock,
  canonicalPageMetricRows: canonicalPageMetricRowsMock,
  pageTrendRowsByPages: pageTrendRowsByPagesMock,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: listByProjectIdMock,
}));

const FILTERS: ProjectPerformanceRequestFilters = {
  range: "28d",
  country: "all",
  startDate: "2026-03-01",
  endDate: "2026-03-28",
};

const NOW = new Date("2026-03-29T12:00:00.000Z");

function makePageIdentity(
  id: number,
  cuid: string,
  url: string,
  extra: Partial<{
    title: string | null;
    canonicalUrl: string | null;
    statusCode: number | null;
  }> = {},
) {
  return {
    id,
    cuid,
    url,
    title: extra.title ?? null,
    canonicalUrl: extra.canonicalUrl ?? null,
    statusCode: extra.statusCode ?? 200,
  };
}

describe("fetchCanonicalPageGroupMetricRows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listProjectGscPropertyIdsMock.mockResolvedValue([10]);
  });

  it("computes positive change on position improvement (matching pages-list sign and 1-decimal rounding)", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(1, "page-improved", "https://example.com/improved/"),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 1,
        pageUrl: "https://example.com/improved/",
        clicks: 25,
        impressions: 500,
        position: 8.25,
        // recent avg = 650 / 100 = 6.5; previous avg = 1000 / 100 = 10.0 -> change = +3.5
        recentWeightedPositionTotal: "650",
        recentWeightTotal: "100",
        previousWeightedPositionTotal: "1000",
        previousWeightTotal: "100",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    expect(canonicalPageMetricRowsMock).toHaveBeenCalledWith(
      [10],
      "all",
      "2026-03-01",
      "2026-03-28",
      "2026-03-22",
      "2026-03-15",
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.change).toBe(3.5);
    expect(result[0]?.ctr).toBe(5);
  });

  it("computes negative change on position deterioration", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(2, "page-worse", "https://example.com/worse/"),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 2,
        pageUrl: "https://example.com/worse/",
        clicks: 12,
        impressions: 240,
        position: 6.1,
        // recent avg = 825 / 100 = 8.25; previous avg = 400 / 100 = 4.0 -> round((4.0 - 8.25) * 10) / 10 = -4.2
        recentWeightedPositionTotal: "825",
        recentWeightTotal: "100",
        previousWeightedPositionTotal: "400",
        previousWeightTotal: "100",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.change).toBe(-4.2);
  });

  it("returns 0 when the weighted position is unchanged between windows", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(3, "page-flat", "https://example.com/flat/"),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 3,
        pageUrl: "https://example.com/flat/",
        clicks: 10,
        impressions: 100,
        position: 5.5,
        recentWeightedPositionTotal: "550",
        recentWeightTotal: "100",
        previousWeightedPositionTotal: "275",
        previousWeightTotal: "50",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.change).toBe(0);
  });

  it("returns null when the previous 7-day window has no data", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(4, "page-new", "https://example.com/new/"),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 4,
        pageUrl: "https://example.com/new/",
        clicks: 8,
        impressions: 80,
        position: 7.2,
        recentWeightedPositionTotal: "576",
        recentWeightTotal: "80",
        previousWeightedPositionTotal: "0",
        previousWeightTotal: "0",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.change).toBeNull();
  });

  it("returns null when the recent 7-day window has no data", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(5, "page-gone", "https://example.com/gone/"),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 5,
        pageUrl: "https://example.com/gone/",
        clicks: 5,
        impressions: 50,
        position: 9.0,
        recentWeightedPositionTotal: null,
        recentWeightTotal: null,
        previousWeightedPositionTotal: "450",
        previousWeightTotal: "50",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.change).toBeNull();
  });

  it("averages only pages with data in both windows, keeping real zeros", async () => {
    // improved +2, worse -1, unchanged 0, no previous window, no recent window
    const windows = [
      ["500", "100", "700", "100"],
      ["600", "100", "500", "100"],
      ["400", "100", "400", "100"],
      ["400", "100", "0", "0"],
      ["0", "0", "400", "100"],
    ] as const;
    listByProjectIdMock.mockResolvedValue(
      windows.map((_, i) =>
        makePageIdentity(i + 1, `page-${i}`, `https://example.com/${i}/`),
      ),
    );
    canonicalPageMetricRowsMock.mockResolvedValue(
      windows.map(([recent, recentWeight, previous, previousWeight], i) => ({
        pageId: i + 1,
        pageUrl: `https://example.com/${i}/`,
        clicks: 10 - i,
        impressions: 100,
        position: 5,
        recentWeightedPositionTotal: recent,
        recentWeightTotal: recentWeight,
        previousWeightedPositionTotal: previous,
        previousWeightTotal: previousWeight,
      })),
    );

    const pages = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });
    const group = { id: 1, cuid: "g", name: "G", rules: [] };
    const summaryOf = (matched: typeof pages) =>
      buildPageGroupSummary({ group, matched, capped: false }).change;

    expect(pages.map((page) => page.change)).toEqual([2, -1, 0, null, null]);
    expect(summaryOf(pages)).toBe(0.33);
    expect(summaryOf(pages.slice(2))).toBe(0);
    expect(summaryOf(pages.slice(3))).toBeNull();
  });

  it("merges equivalent canonical page variants before computing position change", async () => {
    listByProjectIdMock.mockResolvedValue([
      makePageIdentity(1, "page-home", "https://example.com/"),
      makePageIdentity(
        2,
        "page-home-utm",
        "http://example.com/?pk_campaign=GoogleBusiness",
      ),
    ]);
    const rows: CanonicalPageMetricRow[] = [
      {
        pageId: 1,
        pageUrl: "https://example.com/",
        clicks: 18,
        impressions: 684,
        position: 29.3,
        recentWeightedPositionTotal: "260",
        recentWeightTotal: "10",
        previousWeightedPositionTotal: "270",
        previousWeightTotal: "10",
      },
      {
        pageId: 2,
        pageUrl: "http://example.com/?pk_campaign=GoogleBusiness",
        clicks: 2,
        impressions: 100,
        position: 10.6,
        recentWeightedPositionTotal: "50",
        recentWeightTotal: "5",
        previousWeightedPositionTotal: "80",
        previousWeightTotal: "5",
      },
    ];
    canonicalPageMetricRowsMock.mockResolvedValue(rows);

    const result = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });

    // Combined recent: (260 + 50) / (10 + 5) = 310 / 15 = 20.6667
    // Combined previous: (270 + 80) / (10 + 5) = 350 / 15 = 23.3333
    // Change: round((23.3333 - 20.6667) * 10) / 10 = 2.7
    expect(result).toEqual([
      {
        id: "page-home",
        url: "https://example.com/",
        title: null,
        statusCode: 200,
        clicks: 20,
        impressions: 784,
        ctr: 2.55,
        position: 26.91,
        change: 2.7,
      },
    ]);
  });
});

describe("loadPageGroupMetricsContext deduplication", () => {
  const COMPARISON_FILTERS: ProjectPerformanceRequestFilters = {
    range: "28d",
    country: "all",
    startDate: "2026-02-01",
    endDate: "2026-02-28",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reduces connected-project detail reads from 9 to 5 DB calls with identical output", async () => {
    const pageRows = [
      makePageIdentity(1, "page-home", "https://example.com/", {
        title: "Home",
      }),
      makePageIdentity(
        2,
        "page-home-utm",
        "http://example.com/?pk_campaign=GoogleBusiness",
      ),
    ];
    const currentRows: CanonicalPageMetricRow[] = [
      {
        pageId: 1,
        pageUrl: "https://example.com/",
        clicks: 18,
        impressions: 684,
        position: 29.3,
        recentWeightedPositionTotal: "260",
        recentWeightTotal: "10",
        previousWeightedPositionTotal: "270",
        previousWeightTotal: "10",
      },
      {
        pageId: 2,
        pageUrl: "http://example.com/?pk_campaign=GoogleBusiness",
        clicks: 2,
        impressions: 100,
        position: 10.6,
        recentWeightedPositionTotal: "50",
        recentWeightTotal: "5",
        previousWeightedPositionTotal: "80",
        previousWeightTotal: "5",
      },
    ];
    const comparisonRows: CanonicalPageMetricRow[] = [
      {
        pageId: 1,
        pageUrl: "https://example.com/",
        clicks: 10,
        impressions: 400,
        position: 31.0,
        recentWeightedPositionTotal: "310",
        recentWeightTotal: "10",
        previousWeightedPositionTotal: "320",
        previousWeightTotal: "10",
      },
    ];
    const trendRows: PageTrendRow[] = [
      {
        date: "2026-03-01",
        clicks: "5",
        impressions: "120",
        position: "12.5",
      },
    ];

    const setupMocks = () => {
      vi.clearAllMocks();
      listProjectGscPropertyIdsMock.mockResolvedValue([10]);
      listByProjectIdMock.mockResolvedValue(pageRows);
      canonicalPageMetricRowsMock
        .mockResolvedValueOnce(currentRows)
        .mockResolvedValueOnce(comparisonRows);
      pageTrendRowsByPagesMock.mockResolvedValue(trendRows);
    };

    // Baseline: 3 un-preloaded calls (9 DB queries total)
    setupMocks();
    const [baselineCurrent, baselineComparison] = await Promise.all([
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: FILTERS,
        now: NOW,
      }),
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: COMPARISON_FILTERS,
        now: NOW,
      }),
    ]);
    const baselineTrend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: baselineCurrent,
    });

    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(3);
    expect(listByProjectIdMock).toHaveBeenCalledTimes(3);
    const baselineTotalDbCalls =
      listProjectGscPropertyIdsMock.mock.calls.length +
      listByProjectIdMock.mock.calls.length +
      canonicalPageMetricRowsMock.mock.calls.length +
      pageTrendRowsByPagesMock.mock.calls.length;
    expect(baselineTotalDbCalls).toBe(9);

    // Preloaded: 1 context load shared across all 3 calls (5 DB queries total)
    setupMocks();
    const preloaded = await loadPageGroupMetricsContext(42);
    expect(preloaded.canonicalResolver).toBeDefined();
    const resolveCanonicalSpy = vi.spyOn(
      preloaded.canonicalResolver!,
      "resolveCanonical",
    );
    const resolveEquivalentSpy = vi.spyOn(
      preloaded.canonicalResolver!,
      "resolveEquivalent",
    );

    const [preloadedCurrent, preloadedComparison] = await Promise.all([
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: FILTERS,
        now: NOW,
        preloaded,
      }),
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: COMPARISON_FILTERS,
        now: NOW,
        preloaded,
      }),
    ]);
    const preloadedTrend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: preloadedCurrent,
      preloaded,
    });

    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1);
    expect(listByProjectIdMock).toHaveBeenCalledTimes(1);
    expect(canonicalPageMetricRowsMock).toHaveBeenCalledTimes(2);
    expect(pageTrendRowsByPagesMock).toHaveBeenCalledTimes(1);
    expect(pageTrendRowsByPagesMock).toHaveBeenCalledWith(
      [10],
      "all",
      "2026-03-01",
      "2026-03-28",
      [1, 2],
      [
        "https://example.com/",
        "http://example.com/?pk_campaign=GoogleBusiness",
      ],
    );
    const preloadedTotalDbCalls =
      listProjectGscPropertyIdsMock.mock.calls.length +
      listByProjectIdMock.mock.calls.length +
      canonicalPageMetricRowsMock.mock.calls.length +
      pageTrendRowsByPagesMock.mock.calls.length;
    expect(preloadedTotalDbCalls).toBe(5);

    // Preloaded canonicalResolver is reused across both metric calls and trend
    expect(resolveCanonicalSpy).toHaveBeenCalledTimes(3);
    expect(resolveEquivalentSpy).toHaveBeenCalledTimes(1);

    // Identical output
    expect(preloadedCurrent).toEqual(baselineCurrent);
    expect(preloadedComparison).toEqual(baselineComparison);
    expect(preloadedTrend).toEqual(baselineTrend);
  });

  it("short-circuits with 0 pages dumps when project has no GSC properties", async () => {
    listProjectGscPropertyIdsMock.mockResolvedValue([]);

    const preloaded = await loadPageGroupMetricsContext(42);
    expect(preloaded).toEqual({ propertyIds: [], pageIdentities: [] });
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1);
    expect(listByProjectIdMock).not.toHaveBeenCalled();

    const [current, comparison] = await Promise.all([
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: FILTERS,
        now: NOW,
        preloaded,
      }),
      fetchCanonicalPageGroupMetricRows({
        projectId: 42,
        filters: COMPARISON_FILTERS,
        now: NOW,
        preloaded,
      }),
    ]);
    const trend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: [
        {
          id: "page-home",
          url: "https://example.com/",
          clicks: 10,
          impressions: 100,
          ctr: 10,
          position: 5,
        },
      ],
      preloaded,
    });

    expect(current).toEqual([]);
    expect(comparison).toEqual([]);
    expect(trend).toEqual([]);
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1);
    expect(listByProjectIdMock).not.toHaveBeenCalled();
    expect(canonicalPageMetricRowsMock).not.toHaveBeenCalled();
    expect(pageTrendRowsByPagesMock).not.toHaveBeenCalled();
  });

  it("skips pages dump on standalone calls when project has no GSC properties", async () => {
    listProjectGscPropertyIdsMock.mockResolvedValue([]);

    const metrics = await fetchCanonicalPageGroupMetricRows({
      projectId: 42,
      filters: FILTERS,
      now: NOW,
    });
    const trend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: [
        {
          id: "page-home",
          url: "https://example.com/",
          clicks: 10,
          impressions: 100,
          ctr: 10,
          position: 5,
        },
      ],
    });

    expect(metrics).toEqual([]);
    expect(trend).toEqual([]);
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(2);
    expect(listByProjectIdMock).not.toHaveBeenCalled();
    expect(canonicalPageMetricRowsMock).not.toHaveBeenCalled();
    expect(pageTrendRowsByPagesMock).not.toHaveBeenCalled();
  });

  it("supports manual preloaded context without canonicalResolver and standalone fetchPageGroupTrendRows", async () => {
    const pageRows = [
      makePageIdentity(1, "page-home", "https://example.com/"),
      makePageIdentity(2, "page-home-http", "http://example.com/", {
        canonicalUrl: "https://example.com/",
      }),
    ];
    const trendRows: PageTrendRow[] = [
      { date: "2026-03-02", clicks: 4, impressions: 50, position: 8.5 },
    ];
    listProjectGscPropertyIdsMock.mockResolvedValue([10]);
    listByProjectIdMock.mockResolvedValue(pageRows);
    pageTrendRowsByPagesMock.mockResolvedValue(trendRows);

    const matchedPage = {
      id: "page-home",
      url: "https://example.com/",
      clicks: 4,
      impressions: 50,
      ctr: 8,
      position: 8.5,
    };

    const standaloneTrend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: [matchedPage],
    });
    expect(standaloneTrend).toEqual([
      { date: "2026-03-02", clicks: 4, impressions: 50, position: 8.5 },
    ]);
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1);
    expect(listByProjectIdMock).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    pageTrendRowsByPagesMock.mockResolvedValue(trendRows);

    const manualPreloadedTrend = await fetchPageGroupTrendRows({
      projectId: 42,
      filters: FILTERS,
      pages: [matchedPage],
      preloaded: {
        propertyIds: [10],
        pageIdentities: pageRows,
      },
    });
    expect(manualPreloadedTrend).toEqual(standaloneTrend);
    expect(listProjectGscPropertyIdsMock).not.toHaveBeenCalled();
    expect(listByProjectIdMock).not.toHaveBeenCalled();
    expect(pageTrendRowsByPagesMock).toHaveBeenCalledWith(
      [10],
      "all",
      "2026-03-01",
      "2026-03-28",
      [1, 2],
      ["https://example.com/", "http://example.com/"],
    );
  });
});
