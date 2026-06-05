import { describe, expect, it } from "vitest";

describe("project performance chart metric selection", () => {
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

  it("centers constant trend lines instead of pinning them to the chart bottom", async () => {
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

    expect(points).toBe("30.0,130.0 150.0,130.0 270.0,130.0");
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
    ).toBe("30.0,40.0 150.0,130.0 270.0,220.0");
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
    ).toEqual(["30", "20", "10"]);
    expect(
      chartUtils.buildPerformanceChartYAxisTicks([10, 20, 30], {
        inverted: true,
        tickCount: 3,
      }),
    ).toEqual(["10", "20", "30"]);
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
