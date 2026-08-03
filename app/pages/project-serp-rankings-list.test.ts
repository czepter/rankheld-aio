import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/index.vue";

describe("SERP rankings list upgrade", () => {
  it("makes rows clickable to the keyword detail route", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":row-to=");
    expect(source).toContain("/rankings/");
  });

  it("maps rank buckets onto the five-segment position bucket bar, respecting pending", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppPositionBucketBar");
    expect(source).toContain(":top3=");
    expect(source).toContain(":top4to10=");
    expect(source).toContain(":top11to20=");
    expect(source).toContain(":unranked=");
    expect(source).toContain(":pending=");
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
    expect(source).toContain("trendData.value.deltas");
    expect(source).toContain("kpiVolatility");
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

  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("rankingUrl");
    expect(source).toContain("cannibalizationUrls");
  });

  it("uses useKeywordRankings instead of a page-local useAsyncData fetch", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankings(");
  });
});
