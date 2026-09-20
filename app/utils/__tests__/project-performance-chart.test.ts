import { describe, expect, it } from "vitest";

describe("project performance chart metric selection", () => {
  it("summarizes page detail metric cards from the detail trend instead of stale list totals", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.summarizePerformanceTrendMetrics([
        {
          date: "2026-03-07",
          clicks: 4,
          impressions: 14,
          ctr: 0,
          position: 20,
          keywordsTop1: 0,
          keywordsTop3: 0,
          keywordsTop10: 0,
          pagesTop10: 0,
          newKeywords: 0,
          newPages: 0,
        },
        {
          date: "2026-03-08",
          clicks: 6,
          impressions: 5,
          ctr: 0,
          position: 15.44,
          keywordsTop1: 0,
          keywordsTop3: 0,
          keywordsTop10: 0,
          pagesTop10: 0,
          newKeywords: 0,
          newPages: 0,
        },
      ]),
    ).toEqual({
      clicks: 10,
      impressions: 19,
      ctr: 52.63,
      position: 18.8,
    });
  });

  it("starts with clicks and impressions selected like Google Search Console", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    expect(chartUtils?.DEFAULT_SELECTED_PERFORMANCE_METRICS).toEqual([
      "clicks",
      "impressions",
    ]);
  });

  it("normalizes persisted card selection from user properties", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.normalizePerformanceMetrics([
        "position",
        "unknown",
        "clicks",
        "position",
      ]),
    ).toEqual(["clicks", "position"]);
    expect(chartUtils.normalizePerformanceMetrics([])).toEqual([
      "clicks",
      "impressions",
    ]);
    expect(chartUtils.normalizePerformanceMetrics(null)).toEqual([
      "clicks",
      "impressions",
    ]);
  });

  it("toggles additional metrics while keeping at least one metric active", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    const withCtr = chartUtils.togglePerformanceMetric(
      ["clicks", "impressions"],
      "ctr",
    );

    expect(withCtr).toEqual(["clicks", "impressions", "ctr"]);
    expect(chartUtils.togglePerformanceMetric(["clicks"], "clicks")).toEqual([
      "clicks",
    ]);
    expect(chartUtils.togglePerformanceMetric(withCtr, "impressions")).toEqual([
      "clicks",
      "ctr",
    ]);
  });

  it("scales constant positive trend lines against the zero baseline", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    const points = chartUtils.buildPerformanceChartPoints([25.1, 25.1, 25.1], {
      width: 300,
      padding: 30,
      top: 40,
      bottom: 220,
    });

    expect(points).toBe("30.0,40.0 150.0,40.0 270.0,40.0");
  });

  it("inverts position values so better positions are higher in the chart", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartPoints([10, 20, 30], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
        inverted: true,
      }),
    ).toBe("30.0,95.9 150.0,157.9 270.0,220.0");
  });

  it("builds y-axis tick labels in the visual order of the scale", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartYAxisTicks([10, 20, 30], {
        tickCount: 3,
      }),
    ).toEqual(["30", "15", "0"]);
    expect(
      chartUtils.buildPerformanceChartYAxisTicks([10, 20, 30], {
        inverted: true,
        tickCount: 3,
      }),
    ).toEqual(["1", "15,5", "30"]);
  });

  it("starts regular y-axis scales at zero", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartYAxisTicks([23, 68.5, 114], {
        tickCount: 5,
      }),
    ).toEqual(["114", "85,5", "57", "28,5", "0"]);
    expect(
      chartUtils.buildPerformanceChartPoints([23, 68.5, 114], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("30.0,183.7 150.0,111.8 270.0,40.0");
  });

  it("keeps all-zero regular series and their only y-axis label on the bottom baseline", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartPoints([0, 0, 0], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("30.0,220.0 150.0,220.0 270.0,220.0");
    expect(
      chartUtils.buildPerformanceChartYAxisRows(["0"], {
        top: 40,
        bottom: 220,
        tickPositions: [40, 85, 130, 175, 220],
      }),
    ).toEqual([{ label: "0", y: 220 }]);
  });

  it("starts inverted position y-axis scales at one", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartYAxisTicks([10, 20, 30], {
        inverted: true,
        tickCount: 3,
      }),
    ).toEqual(["1", "15,5", "30"]);
    expect(
      chartUtils.buildPerformanceChartPoints([10, 20, 30], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
        inverted: true,
      }),
    ).toBe("30.0,95.9 150.0,157.9 270.0,220.0");
  });

  it("labels the y-axis on the same fixed domain the points are plotted on", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    // Rank metrics pin the domain to the full SERP (1..100) so ranks stay
    // comparable across keywords. The axis must use that same domain, or a
    // rank-18 point reads as ~5 against data-derived labels.
    expect(
      chartUtils.buildPerformanceChartYAxisTicks([18, 19, 20], {
        inverted: true,
        tickCount: 5,
        minValue: 1,
        maxValue: 100,
      }),
    ).toEqual(["1", "25,8", "50,5", "75,3", "100"]);
    expect(
      chartUtils.buildPerformanceChartPoints([18, 19, 20], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
        inverted: true,
        minValue: 1,
        maxValue: 100,
      }),
    ).toBe("30.0,70.9 150.0,72.7 270.0,74.5");
  });

  it("builds x-axis ticks from available trend dates", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartXAxisTicks(
        [
          { date: "2026-03-02", clicks: 1 },
          { date: "2026-03-10", clicks: 1 },
          { date: "2026-03-18", clicks: 1 },
          { date: "2026-03-26", clicks: 1 },
          { date: "2026-04-03", clicks: 1 },
        ],
        {
          width: 300,
          padding: 30,
          maxTicks: 3,
        },
      ),
    ).toEqual([
      { label: "02.03.26", x: 30 },
      { label: "18.03.26", x: 150 },
      { label: "03.04.26", x: 270 },
    ]);
  });

  it("uses the measured container width for full-width chart rendering", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(chartUtils.resolvePerformanceChartWidth(1640, 920)).toBe(1640);
    expect(chartUtils.resolvePerformanceChartWidth(0, 920)).toBe(920);
    expect(chartUtils.resolvePerformanceChartWidth(Number.NaN, 920)).toBe(920);
  });

  it("does not render a selected metric as a fake zero line when trend values are missing", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);

    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.buildPerformanceChartPoints(
        [
          chartUtils.getPerformanceTrendMetricValue(
            { date: "2026-03-01", clicks: 4 },
            "position",
          ),
          chartUtils.getPerformanceTrendMetricValue(
            { date: "2026-03-02", clicks: 2 },
            "position",
          ),
        ],
        {
          width: 300,
          padding: 30,
          top: 40,
          bottom: 220,
        },
      ),
    ).toBe("");
  });
});

describe("project performance ranking-count metrics", () => {
  const modulePath = "../project-performance-chart";

  it("exposes ranking visibility metrics with chart types", async () => {
    const chartUtils = await import(modulePath);

    const metricFor = (key: string) =>
      chartUtils.PERFORMANCE_CHART_METRICS.find(
        (metric: { key: string }) => metric.key === key,
      );

    expect(metricFor("keywordsTop1")?.chartType).toBe("line");
    expect(metricFor("keywordsTop3")?.chartType).toBe("line");
    expect(metricFor("keywordsTop10")?.chartType).toBe("line");
    expect(metricFor("pagesTop10")?.chartType).toBe("line");
    expect(metricFor("newKeywords")?.chartType).toBe("bar");
    expect(metricFor("newPages")?.chartType).toBe("bar");

    // existing metrics default to line rendering
    expect(metricFor("clicks")?.chartType).toBe("line");
  });

  it("reads ranking-count values from trend points", async () => {
    const chartUtils = await import(modulePath);

    const point = {
      date: "2026-05-10",
      clicks: 5,
      keywordsTop1: 2,
      keywordsTop3: 7,
      keywordsTop10: 19,
      pagesTop10: 4,
      newKeywords: 3,
      newPages: 6,
    };

    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "keywordsTop1"),
    ).toBe(2);
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "keywordsTop3"),
    ).toBe(7);
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "keywordsTop10"),
    ).toBe(19);
    expect(chartUtils.getPerformanceTrendMetricValue(point, "pagesTop10")).toBe(
      4,
    );
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "newKeywords"),
    ).toBe(3);
    expect(chartUtils.getPerformanceTrendMetricValue(point, "newPages")).toBe(
      6,
    );
  });

  it("returns null ranking-count values when a trend point omits them", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.getPerformanceTrendMetricValue(
        { date: "2026-05-10", clicks: 5 },
        "keywordsTop10",
      ),
    ).toBeNull();
  });

  it("toggles and persists a ranking metric like the core metrics", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.togglePerformanceMetric(["clicks"], "keywordsTop10"),
    ).toEqual(["clicks", "keywordsTop10"]);
    expect(
      chartUtils.normalizePerformanceMetrics(["keywordsTop10", "clicks"]),
    ).toEqual(["clicks", "keywordsTop10"]);
  });

  it("builds zero-baselined bars scaled to the series maximum", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.buildPerformanceChartBars([0, 5, 10], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toEqual([
      { x: 30, y: 220, height: 0 },
      { x: 150, y: 130, height: 90 },
      { x: 270, y: 40, height: 180 },
    ]);
  });

  it("omits bars for non-finite values", async () => {
    const chartUtils = await import(modulePath);

    const bars = chartUtils.buildPerformanceChartBars([null, 4], {
      width: 300,
      padding: 30,
      top: 40,
      bottom: 220,
    });

    expect(bars[0]).toBeNull();
    expect(bars[1]).toMatchObject({ x: 270, height: 180 });
  });
});

describe("project performance chart hover tooltip", () => {
  const modulePath = "../project-performance-chart";

  it("selects the nearest trend index from a pointer x-coordinate", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.resolvePerformanceChartHoverIndex(91, {
        count: 6,
        width: 300,
        padding: 30,
      }),
    ).toBe(1);
    expect(
      chartUtils.resolvePerformanceChartHoverIndex(500, {
        count: 6,
        width: 300,
        padding: 30,
      }),
    ).toBe(5);
    expect(
      chartUtils.resolvePerformanceChartHoverIndex(40, {
        count: 0,
        width: 300,
        padding: 30,
      }),
    ).toBeNull();
  });

  it("keeps tooltip boxes inside the chart viewport", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.resolvePerformanceChartTooltipX({
        anchorX: 35,
        chartWidth: 300,
        tooltipWidth: 120,
        padding: 16,
        offset: 12,
      }),
    ).toBe(47);
    expect(
      chartUtils.resolvePerformanceChartTooltipX({
        anchorX: 270,
        chartWidth: 300,
        tooltipWidth: 120,
        padding: 16,
        offset: 12,
      }),
    ).toBe(138);
  });

  it("formats tooltip dates and metric values for the German UI", async () => {
    const chartUtils = await import(modulePath);

    expect(chartUtils.formatPerformanceChartTooltipDate("2026-04-15")).toBe(
      "Mittwoch, 15. Apr.",
    );
    expect(
      chartUtils.formatPerformanceChartTooltipValue(40, "impressions"),
    ).toBe("40");
    expect(chartUtils.formatPerformanceChartTooltipValue(0.123, "ctr")).toBe(
      "0,1 %",
    );
    expect(chartUtils.formatPerformanceChartTooltipValue(null, "clicks")).toBe(
      "-",
    );
  });

  it("builds point coordinates while preserving missing-value indexes", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.buildPerformanceChartPointCoordinates([0, null, 10], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toEqual([{ x: 30, y: 220 }, null, { x: 270, y: 40 }]);
  });

  it("normalizes saved annotations with multiple keyword and page links", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.normalizePerformanceChartAnnotations([
        {
          id: "note-1",
          date: "2026-04-15",
          note: " Core update ",
          keywords: ["shoes", "shoes", " boots\nsandals "],
          pages: ["/a", "/a", "/b\n/c"],
          createdAt: "2026-04-16T10:00:00.000Z",
        },
        {
          id: "",
          date: "bad",
          note: "missing identity",
        },
      ]),
    ).toEqual([
      {
        id: "note-1",
        date: "2026-04-15",
        note: "Core update",
        keywords: ["shoes", "boots", "sandals"],
        pages: ["/a", "/b", "/c"],
        createdAt: "2026-04-16T10:00:00.000Z",
      },
    ]);
  });

  it("preselects annotation dialog dates from the active point or latest chart date", async () => {
    const chartUtils = await import(modulePath);
    const trend = [
      { date: "bad-date", clicks: 1 },
      { date: "2026-06-08", clicks: 2 },
      { date: "2026-06-10", clicks: 3 },
    ];

    expect(chartUtils.resolvePerformanceAnnotationDate(trend[1], trend)).toBe(
      "2026-06-08",
    );
    expect(chartUtils.resolvePerformanceAnnotationDate(null, trend)).toBe(
      "2026-06-10",
    );
    expect(
      chartUtils.resolvePerformanceAnnotationDate(null, [
        { date: "", clicks: 1 },
      ]),
    ).toBe("");
  });

  it("bounds annotation dates from first source data day through today", async () => {
    const chartUtils = await import(modulePath);
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(
      now.getMonth() + 1,
    ).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const tomorrowIso = `${tomorrow.getFullYear()}-${String(
      tomorrow.getMonth() + 1,
    ).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

    const bounds = chartUtils.resolvePerformanceAnnotationDateBounds({
      dateRange: { start: "2026-06-03", end: "2026-06-10" },
      trend: [
        { date: "2026-06-01", clicks: 2 },
        { date: "2026-06-05", clicks: 3 },
        { date: "2026-06-09", clicks: 4 },
      ],
    });
    expect(bounds.min).toBe("2026-06-01");
    expect([todayIso, tomorrowIso]).toContain(bounds.max);

    const emptyBounds = chartUtils.resolvePerformanceAnnotationDateBounds({
      dateRange: undefined,
      trend: [],
    });
    expect(emptyBounds.min).toBe("");
    expect([todayIso, tomorrowIso]).toContain(emptyBounds.max);
  });

  it("chooses an intelligent default chart scale from the selected date range", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.resolvePerformanceChartScale({
        start: "2026-05-15",
        end: "2026-06-14",
      }),
    ).toBe("day");
    expect(
      chartUtils.resolvePerformanceChartScale({
        start: "2026-03-15",
        end: "2026-06-14",
      }),
    ).toBe("week");
    expect(
      chartUtils.resolvePerformanceChartScale({
        start: "2025-06-15",
        end: "2026-06-14",
      }),
    ).toBe("month");
  });

  it("aggregates chart trend points by week and month", async () => {
    const chartUtils = await import(modulePath);
    const trend = [
      {
        date: "2026-03-30",
        clicks: 2,
        impressions: 20,
        ctr: 0.1,
        position: 6,
        newKeywords: 1,
      },
      {
        date: "2026-03-31",
        clicks: 4,
        impressions: 40,
        ctr: 0.1,
        position: 9,
        newKeywords: 2,
      },
      {
        date: "2026-04-01",
        clicks: 6,
        impressions: 60,
        ctr: 0.1,
        position: 12,
        newKeywords: 3,
      },
    ];

    expect(chartUtils.scalePerformanceTrend(trend, "week")).toEqual([
      {
        date: "2026-03-30",
        clicks: 12,
        impressions: 120,
        ctr: 0.1,
        position: 10,
        newKeywords: 6,
      },
    ]);

    expect(chartUtils.scalePerformanceTrend(trend, "month")).toEqual([
      {
        date: "2026-03-01",
        clicks: 6,
        impressions: 60,
        ctr: 0.1,
        position: 8,
        newKeywords: 3,
      },
      {
        date: "2026-04-01",
        clicks: 6,
        impressions: 60,
        ctr: 0.1,
        position: 12,
        newKeywords: 3,
      },
    ]);
  });

  it("ignores impossible calendar dates when aggregating chart trend points", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.scalePerformanceTrend(
        [
          { date: "2026-02-28", clicks: 2, impressions: 20 },
          { date: "2026-02-31", clicks: 100, impressions: 1000 },
          { date: "2026-03-01", clicks: 4, impressions: 40 },
        ],
        "week",
      ),
    ).toEqual([
      {
        date: "2026-02-23",
        clicks: 6,
        impressions: 60,
        ctr: 0.1,
      },
    ]);
  });

  it("builds visible annotation marker details for grouped chart annotations", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.buildPerformanceAnnotationMarkers({
        annotations: [
          {
            id: "note-1",
            date: "2026-05-25",
            note: "2 neue Babybauch Stories",
            keywords: ["babybauch"],
            pages: ["/stories"],
            createdAt: "2026-05-25T09:00:00.000Z",
          },
          {
            id: "note-2",
            date: "2026-05-26",
            note: "SERP Layout geändert",
            keywords: [],
            pages: [],
            createdAt: "2026-05-26T09:00:00.000Z",
          },
        ],
        scale: "week",
        trend: [
          { date: "2026-05-18", clicks: 1 },
          { date: "2026-05-25", clicks: 1 },
        ],
        width: 300,
        padding: 30,
      }),
    ).toEqual([
      {
        id: "note-1-note-2",
        date: "2026-05-25",
        x: 270,
        number: 1,
        label: "2 neue Babybauch Stories, SERP Layout geändert",
        annotations: [
          {
            id: "note-1",
            sourceDate: "2026-05-25",
            note: "2 neue Babybauch Stories",
            keywords: ["babybauch"],
            pages: ["/stories"],
          },
          {
            id: "note-2",
            sourceDate: "2026-05-26",
            note: "SERP Layout geändert",
            keywords: [],
            pages: [],
          },
        ],
      },
    ]);
  });

  it("formats aggregated chart bucket ranges for weekly and monthly views", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.formatPerformanceChartScaleDateRange("2026-05-04", "week"),
    ).toBe("4. Mai - 10. Mai");
    expect(
      chartUtils.formatPerformanceChartScaleDateRange("2026-06-08", "week", {
        start: "2026-03-16",
        end: "2026-06-12",
      }),
    ).toBe("8. Juni - 12. Juni");
    expect(
      chartUtils.formatPerformanceChartScaleDateRange("2026-05-01", "month"),
    ).toBe("1. Mai - 31. Mai");
    expect(
      chartUtils.formatPerformanceChartScaleDateRange("2026-03-01", "month", {
        start: "2026-03-16",
        end: "2026-06-12",
      }),
    ).toBe("16. März - 31. März");
    expect(
      chartUtils.formatPerformanceChartScaleDateRange("2026-05-04", "day"),
    ).toBe("Montag, 4. Mai");
  });
});

describe("project page detail chart metrics", () => {
  const modulePath = "../project-performance-chart";

  it("exposes page-level query coverage metrics", async () => {
    const chartUtils = await import(modulePath);

    const metricFor = (key: string) =>
      chartUtils.PERFORMANCE_CHART_METRICS.find(
        (metric: { key: string }) => metric.key === key,
      );

    expect(metricFor("queries")?.label).toBe("Queries");
    expect(metricFor("queriesTop1")?.label).toBe("Top 1");
    expect(metricFor("queriesTop3")?.label).toBe("Top 3");
    expect(metricFor("queriesTop10")?.label).toBe("Top 10");
  });

  it("reads page-level query coverage values from trend points", async () => {
    const chartUtils = await import(modulePath);

    const point = {
      date: "2026-05-10",
      clicks: 5,
      queries: 12,
      queriesTop1: 1,
      queriesTop3: 4,
      queriesTop10: 9,
    };

    expect(chartUtils.getPerformanceTrendMetricValue(point, "queries")).toBe(
      12,
    );
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "queriesTop1"),
    ).toBe(1);
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "queriesTop3"),
    ).toBe(4);
    expect(
      chartUtils.getPerformanceTrendMetricValue(point, "queriesTop10"),
    ).toBe(9);
  });
});

describe("project performance chart trend line", () => {
  const modulePath = "../project-performance-chart";

  it("draws a two-point least-squares regression line, not a first-to-last connector", async () => {
    const chartUtils = await import(modulePath);

    // Least squares over [10, 30, 20, 40] → slope 8, intercept 13
    // → fitted endpoints 13 and 37 (distinct from raw first 10 / last 40).
    expect(
      chartUtils.buildPerformanceChartTrendLine([10, 30, 20, 40], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("30.0,161.5 270.0,53.5");
  });

  it("shares the series value domain so it aligns with the actual line", async () => {
    const chartUtils = await import(modulePath);

    // Perfectly linear data: regression endpoints equal the raw endpoints.
    expect(
      chartUtils.buildPerformanceChartTrendLine([10, 20, 30], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("30.0,160.0 270.0,40.0");
  });

  it("inverts the trend line for position metrics", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.buildPerformanceChartTrendLine([10, 20, 30], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
        inverted: true,
      }),
    ).toBe("30.0,95.9 270.0,220.0");
  });

  it("skips null gaps and spans the first to last finite index", async () => {
    const chartUtils = await import(modulePath);

    // Nulls at the edges: regression runs over indices 1..3 with values 10,20,30.
    expect(
      chartUtils.buildPerformanceChartTrendLine([null, 10, 20, 30, null], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("90.0,160.0 210.0,40.0");
  });

  it("returns an empty string with fewer than two finite points", async () => {
    const chartUtils = await import(modulePath);

    expect(
      chartUtils.buildPerformanceChartTrendLine([null, 42], {
        width: 300,
        padding: 30,
        top: 40,
        bottom: 220,
      }),
    ).toBe("");
  });

  it("fixes the exactRank domain at 1-100 regardless of data range", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);
    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    const options = {
      width: 920,
      padding: 54,
      top: 42,
      bottom: 230,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    };

    // Two values (4 and 6) that would otherwise auto-scale to a tight 4-6 domain.
    const tight = chartUtils.buildPerformanceChartPointCoordinates(
      [4, 6],
      options,
    );
    // With a fixed 1-100 domain, rank 4 and rank 6 must sit close to the top
    // (low pixel y, since inverted+top-is-best), not spread across the chart.
    const plotHeight = options.bottom - options.top;
    expect(tight[0]!.y).toBeLessThan(options.top + plotHeight * 0.1);
    expect(tight[1]!.y).toBeLessThan(options.top + plotHeight * 0.1);

    // Without the fixed domain, the same two values auto-scale and spread out.
    const auto = chartUtils.buildPerformanceChartPointCoordinates([4, 6], {
      ...options,
      minValue: undefined,
      maxValue: undefined,
    });
    expect(auto[1]!.y - auto[0]!.y).not.toBeCloseTo(
      tight[1]!.y - tight[0]!.y,
      1,
    );
  });

  it("exposes exactRank as a chart metric with a getter", async () => {
    const modulePath = "../project-performance-chart";
    const chartUtils = await import(modulePath).catch(() => null);
    expect(chartUtils).not.toBeNull();
    if (!chartUtils) return;

    expect(
      chartUtils.PERFORMANCE_CHART_METRICS.some(
        (m: { key: string }) => m.key === "exactRank",
      ),
    ).toBe(true);

    expect(
      chartUtils.getPerformanceTrendMetricValue(
        { date: "2026-07-01", clicks: 0, exactRank: 7 },
        "exactRank",
      ),
    ).toBe(7);
  });
});

describe("project performance chart sparse trend alignment", () => {
  const modulePath = "../project-performance-chart";

  it("pads a trend with only a late data point out to the full date-range grid instead of leaving it a single point", async () => {
    const chartUtils = await import(modulePath);

    // SERP trend only has an entry for dates with a measurement (see
    // getProjectSerpTrend) — here the only measured week is at the end of a
    // ~13-week range.
    const aligned = chartUtils.alignPerformanceTrendToDateRange(
      [{ date: "2026-07-27", clicks: 0, position: 20.6 }],
      { start: "2026-05-04", end: "2026-08-02" },
      "week",
    );

    // Padded out to one bucket per week across the range, not left as a
    // single-item array.
    expect(aligned.length).toBeGreaterThan(1);
    expect(aligned[0]!.date).toBe("2026-05-04");
    expect(aligned[aligned.length - 1]!.date).toBe("2026-07-27");
    expect(aligned[aligned.length - 1]!.position).toBe(20.6);
    // Every earlier bucket is an unmeasured placeholder.
    expect(
      aligned
        .slice(0, -1)
        .every((point: { position?: number }) => point.position === undefined),
    ).toBe(true);
  });

  it("positions the sole real point near the chart's right edge, not the left edge, when it falls at the end of the range", async () => {
    const chartUtils = await import(modulePath);

    const aligned = chartUtils.alignPerformanceTrendToDateRange(
      [{ date: "2026-07-27", clicks: 0, position: 20.6 }],
      { start: "2026-05-04", end: "2026-08-02" },
      "week",
    );
    const values = aligned.map((point: { position?: number }) =>
      typeof point.position === "number" ? point.position : null,
    );

    const options = {
      width: 920,
      padding: 54,
      top: 42,
      bottom: 230,
      inverted: true,
    };
    const coordinates = chartUtils.buildPerformanceChartPointCoordinates(
      values,
      options,
    );
    const plotted = coordinates.find(
      (point: { x: number; y: number } | null) => point !== null,
    );

    expect(plotted).toBeTruthy();
    // Right edge (chartWidth - padding), not the left edge (padding) the
    // pre-fix index math would have placed it at.
    expect(plotted!.x).toBeGreaterThan(options.width - options.padding - 20);
  });

  it("falls back to the unpadded scaled trend when no date range is available", async () => {
    const chartUtils = await import(modulePath);
    const trend = [{ date: "2026-07-27", clicks: 0, position: 20.6 }];

    expect(
      chartUtils.alignPerformanceTrendToDateRange(trend, undefined, "week"),
    ).toEqual(chartUtils.scalePerformanceTrend(trend, "week"));
  });
});

describe("project performance chart bucket aggregation", () => {
  it("declares axis inversion and fixed domain on the metric itself", async () => {
    const { getPerformanceMetricDefinition } =
      await import("../project-performance-chart");

    // getPerformanceMetricDefinition is generic over the key, so the return
    // type is already narrowed to the matching entry and always carries
    // inverted/domain as optional fields — no widening cast needed.
    const exactRank = getPerformanceMetricDefinition("exactRank");
    expect(exactRank.inverted).toBe(true);
    expect(exactRank.domain).toEqual({ min: 1, max: 100 });

    const position = getPerformanceMetricDefinition("position");
    expect(position.inverted).toBe(true);
    expect(position.domain).toBeUndefined();

    const clicks = getPerformanceMetricDefinition("clicks");
    expect(clicks.inverted).toBeUndefined();
  });

  it("keeps exactRank when grouping days into weeks and months", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 0, exactRank: 13 },
      { date: "2026-08-04", clicks: 0, exactRank: 11 },
      { date: "2026-08-05", clicks: 0, exactRank: 12 },
    ];

    expect(scalePerformanceTrend(trend, "week")[0]?.exactRank).toBe(12);
    expect(scalePerformanceTrend(trend, "month")[0]?.exactRank).toBe(12);
  });

  it("sums flow metrics and averages stock metrics over a bucket", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 2, newKeywords: 1 },
      { date: "2026-08-04", clicks: 3, newKeywords: 4 },
    ];

    const weekly = scalePerformanceTrend(trend, "week")[0];
    expect(weekly?.clicks).toBe(5);
    expect(weekly?.newKeywords).toBe(5);
  });

  it("keeps the impression-weighted rule for GSC position instead of a plain mean", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 0, impressions: 100, position: 10 },
      { date: "2026-08-04", clicks: 0, impressions: 1, position: 30 },
    ];

    // A plain mean would be 20. Weighted by impressions it is ~10.2.
    expect(scalePerformanceTrend(trend, "week")[0]?.position).toBe(10.2);
  });

  it("derives bucket CTR from summed clicks and impressions, never from averaged daily CTR", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 1, impressions: 1, ctr: 1 },
      { date: "2026-08-04", clicks: 0, impressions: 9, ctr: 0 },
    ];

    // Averaging the daily CTRs would give 0.5. The real weekly CTR is 1/10.
    expect(scalePerformanceTrend(trend, "week")[0]?.ctr).toBeCloseTo(0.1, 10);
  });

  it("distinguishes a measured zero from an absent value when bucketing impressions", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    // Every day in this bucket explicitly measured 0 impressions. That is
    // real data, not a missing measurement — the old allowlist-based grouper
    // conflated the two (it gated emission on `sum > 0`, so an all-zero
    // bucket silently disappeared). This is a deliberate behaviour change:
    // "measured zero" now renders as a zero line, not a gap.
    const measuredZeroTrend = [
      { date: "2026-08-03", clicks: 0, impressions: 0 },
      { date: "2026-08-04", clicks: 0, impressions: 0 },
    ];
    expect(
      scalePerformanceTrend(measuredZeroTrend, "week")[0]?.impressions,
    ).toBe(0);

    // No day in this bucket carries an impressions field at all — nothing
    // was measured, so the field must stay absent (undefined), never
    // coerced to 0. This is the other half of the same rule.
    const unmeasuredTrend = [
      { date: "2026-08-03", clicks: 0 },
      { date: "2026-08-04", clicks: 0 },
    ];
    expect(
      scalePerformanceTrend(unmeasuredTrend, "week")[0]?.impressions,
    ).toBeUndefined();
  });

  it("tolerates trend points that carry no clicks field at all", async () => {
    const { scalePerformanceTrend, summarizePerformanceTrendMetrics } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", exactRank: 13 },
      { date: "2026-08-04", exactRank: 11 },
    ];

    expect(scalePerformanceTrend(trend, "week")[0]?.clicks).toBeUndefined();
    expect(summarizePerformanceTrendMetrics(trend).clicks).toBe(0);
  });

  it("does not invent a zero-click bucket when padding a range", async () => {
    const { alignPerformanceTrendToDateRange } =
      await import("../project-performance-chart");

    const padded = alignPerformanceTrendToDateRange(
      [{ date: "2026-08-03", exactRank: 13 }],
      { start: "2026-08-03", end: "2026-08-04" },
      "day",
    );

    expect(padded).toHaveLength(2);
    expect(padded[1]?.clicks).toBeUndefined();
  });

  it("resamples the Search Console ranking counts with `last`, never `sum`", async () => {
    const { getPerformanceMetricDefinition } =
      await import("../project-performance-chart");

    // Stocks: how many keywords STOOD in that bucket on that day. They were
    // declared `sum`, which reported seven times the keywords in a weekly
    // bucket — the same mistake the OnPage metrics have a test against.
    for (const key of [
      "keywordsTop1",
      "keywordsTop3",
      "keywordsTop10",
      "pagesTop3",
      "pagesTop10",
    ] as const) {
      expect(getPerformanceMetricDefinition(key).aggregation, key).toBe("last");
    }

    // Flows: what appeared that day, so a week really is their total.
    for (const key of ["newKeywords", "newPages"] as const) {
      expect(getPerformanceMetricDefinition(key).aggregation, key).toBe("sum");
    }
  });

  it("registers the SERP keyword detail metrics with their bucket rules", async () => {
    const { getPerformanceMetricDefinition } =
      await import("../project-performance-chart");

    // Flow: what happened that day. Summing a week gives "21 changes this
    // week"; averaging would describe an average day nobody asked about.
    expect(getPerformanceMetricDefinition("serpMovement").aggregation).toBe(
      "sum",
    );
    // Stock: what was true that day. A sum would claim 28 competitors where
    // four stood on seven days.
    expect(
      getPerformanceMetricDefinition("competitorsPresent").aggregation,
    ).toBe("avg");
    // Step: holds its value until the month changes.
    expect(getPerformanceMetricDefinition("searchVolume").aggregation).toBe(
      "last",
    );
    // Already an extremum — inherits its own, not a mean of rolling extremes.
    expect(getPerformanceMetricDefinition("bestRankRolling").aggregation).toBe(
      "min",
    );
    expect(getPerformanceMetricDefinition("worstRankRolling").aggregation).toBe(
      "max",
    );
    expect(getPerformanceMetricDefinition("rankRangeRolling").aggregation).toBe(
      "max",
    );
  });

  it("shares the rank domain across every rank-like metric so they can be read together", async () => {
    const { getPerformanceMetricDefinition } =
      await import("../project-performance-chart");

    for (const key of [
      "exactRank",
      "avgRankRolling",
      "bestRankRolling",
      "worstRankRolling",
    ] as const) {
      expect(getPerformanceMetricDefinition(key).domain).toEqual({
        min: 1,
        max: 100,
      });
      expect(getPerformanceMetricDefinition(key).inverted).toBe(true);
    }

    // A span, not a position: bigger is worse but it is not a rank.
    const range = getPerformanceMetricDefinition("rankRangeRolling");
    expect(range.domain).toBeUndefined();
    expect(range.inverted).toBeUndefined();
  });

  it("describes the best/worst band by its two edges rather than a value field", async () => {
    const { getPerformanceMetricDefinition } =
      await import("../project-performance-chart");

    const band = getPerformanceMetricDefinition("bestWorstBand");
    expect(band.chartType).toBe("band");
    expect(band.bandKeys).toEqual(["bestRankRolling", "worstRankRolling"]);
    expect(band).not.toHaveProperty("aggregation");
  });

  it("reads each new metric off its own field instead of falling back to clicks", async () => {
    const { getPerformanceTrendMetricValue } =
      await import("../project-performance-chart");

    const point = {
      date: "2026-08-03",
      clicks: 99,
      competitorsPresent: 4,
      serpMovement: 3,
      featureCount: 2,
      searchVolume: 30,
      avgRankRolling: 12.5,
    };

    expect(getPerformanceTrendMetricValue(point, "competitorsPresent")).toBe(4);
    expect(getPerformanceTrendMetricValue(point, "serpMovement")).toBe(3);
    expect(getPerformanceTrendMetricValue(point, "featureCount")).toBe(2);
    expect(getPerformanceTrendMetricValue(point, "searchVolume")).toBe(30);
    expect(getPerformanceTrendMetricValue(point, "avgRankRolling")).toBe(12.5);
  });

  it("builds a band polygon from the upper edge forward and the lower edge back", async () => {
    const {
      buildPerformanceChartBandSegments,
      buildPerformanceChartPointCoordinates,
    } = await import("../project-performance-chart");

    const options = {
      width: 100,
      padding: 10,
      top: 0,
      bottom: 100,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    };

    const segments = buildPerformanceChartBandSegments(
      [5, 5, 5],
      [9, 9, 9],
      options,
    );

    expect(segments).toHaveLength(1);
    const coordinates = segments[0]!.split(" ");
    expect(coordinates).toHaveLength(6);
    // Forward along the top edge, then back along the bottom edge.
    expect(coordinates[0]!.split(",")[0]).toBe("10.0");
    expect(coordinates[2]!.split(",")[0]).toBe("90.0");
    expect(coordinates[3]!.split(",")[0]).toBe("90.0");
    expect(coordinates[5]!.split(",")[0]).toBe("10.0");

    // The x sequence alone proves the winding order, not which series each
    // half reads from. A backward half that reuses the upper edge's y (e.g.
    // a copy-paste of `p.upper.y` where `p.lower.y` belongs) would keep this
    // exact x sequence — same winding — while collapsing the polygon to zero
    // height. Derive the expected y from buildPerformanceChartPointCoordinates
    // so this pins which series feeds each half, not a hardcoded pixel value.
    const upperCoordinates = buildPerformanceChartPointCoordinates(
      [5, 5, 5],
      options,
    );
    const lowerCoordinates = buildPerformanceChartPointCoordinates(
      [9, 9, 9],
      options,
    );
    expect(coordinates[0]!.split(",")[1]).toBe(
      upperCoordinates[0]!.y.toFixed(1),
    );
    expect(coordinates[2]!.split(",")[1]).toBe(
      upperCoordinates[2]!.y.toFixed(1),
    );
    expect(coordinates[3]!.split(",")[1]).toBe(
      lowerCoordinates[2]!.y.toFixed(1),
    );
    expect(coordinates[5]!.split(",")[1]).toBe(
      lowerCoordinates[0]!.y.toFixed(1),
    );
  });

  it("breaks the band at gaps rather than spanning a period it never measured", async () => {
    const { buildPerformanceChartBandSegments } =
      await import("../project-performance-chart");

    const options = {
      width: 100,
      padding: 10,
      top: 0,
      bottom: 100,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    };

    const segments = buildPerformanceChartBandSegments(
      [5, 5, null, 5, 5],
      [9, 9, null, 9, 9],
      options,
    );

    expect(segments).toHaveLength(2);

    // A gap on only one edge must also break the run — the `||` check in
    // buildPerformanceChartBandSegments exists for exactly this asymmetric
    // case, where the other edge still has a value at that index.
    const oneSidedGap = buildPerformanceChartBandSegments(
      [5, 5, 5, 5, 5],
      [9, 9, null, 9, 9],
      options,
    );

    expect(oneSidedGap).toHaveLength(2);
  });

  it("skips a single-day run, which has no area to fill", async () => {
    const { buildPerformanceChartBandSegments } =
      await import("../project-performance-chart");

    expect(
      buildPerformanceChartBandSegments([5, null, 5], [9, null, 9], {
        width: 100,
        padding: 10,
        top: 0,
        bottom: 100,
        inverted: true,
        minValue: 1,
        maxValue: 100,
      }),
    ).toEqual([]);
  });

  it("puts a band edge and the rank line at the same height for the same rank", async () => {
    const { buildPerformanceChartBandSegments, buildPerformanceChartPoints } =
      await import("../project-performance-chart");

    const options = {
      width: 100,
      padding: 10,
      top: 0,
      bottom: 100,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    };

    const line = buildPerformanceChartPoints([5, 5], options).split(" ");
    const band = buildPerformanceChartBandSegments(
      [5, 5],
      [9, 9],
      options,
    )[0]!.split(" ");

    expect(band[0]).toBe(line[0]);
  });
});
