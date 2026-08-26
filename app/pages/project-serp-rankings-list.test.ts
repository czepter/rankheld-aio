import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/index.vue";

describe("SERP rankings list upgrade", () => {
  it("makes rows clickable to the keyword detail route", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":row-to=");
    expect(source).toContain("/rankings/");
  });

  it("reuses the exact GSC date-range/compare mechanism instead of a second, SERP-only picker", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_PERIOD_OPTIONS");
    expect(source).toContain("normalizeProjectPerformanceFilters(");
    expect(source).not.toContain("AppSerpRangeSwitcher");
  });

  it("feeds useSerpTrend the shared filters reactively", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useSerpTrend(projectId, serpDateFilters)");
  });

  it("shows compare-window deltas and a volatility stat on the avg/visibility KPIs", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useSerpKpiCards(");
    expect(
      readFileSync("app/composables/useSerpKpiCards.ts", "utf8"),
    ).toContain("kpiVolatility");
  });

  it("passes a real date-range-label to the chart instead of the hardcoded default", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":date-range-label=");
  });

  it("shows an empty state instead of the chart's fake fallback data when nothing is tracked", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppEmptyState");
    expect(source).toContain("data.summary.trackedCount === 0");
  });

  it("aggregates rather than repeating the keyword list — no bottom table, no second search", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).not.toContain("AppPrototypeToolbar");
    expect(source).not.toContain("rankingColumns");
    expect(source).not.toContain("rankingRows");
    expect(source).not.toContain("ranking-search");
  });

  it("keeps the KPI strip, trend chart and the three aggregate cards", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppMetricCard");
    expect(source).toContain("AppPrototypeTrendChart");
    expect(source).toContain("trend.pagesTitle");
    expect(source).toContain("trend.keywordsTitle");
    expect(source).toContain("trend.groupsTitle");
  });

  it("uses useKeywordRankings instead of a page-local useAsyncData fetch", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankings(");
  });

  it("refuses to deselect the last chart metric instead of reimplementing the guard inline", () => {
    // Several KPI cards are selectable here, so — unlike the keyword detail
    // page's single selectable card — the empty-selection state is reached
    // by deselecting all of them, not by one click. Either way,
    // normalizePerformanceMetrics falls back to ["clicks","impressions"] on
    // an empty array, which would draw chartTrend's placeholder `clicks: 0`
    // as a real series. togglePerformanceMetric already guards against
    // emptying the last metric; reuse it instead of reimplementing the
    // guard inline.
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("togglePerformanceMetric(");
    expect(source).not.toMatch(
      /selectedChartMetrics\.value\.includes\(metric\)\s*\?\s*selectedChartMetrics\.value\.filter/,
    );
  });
});
