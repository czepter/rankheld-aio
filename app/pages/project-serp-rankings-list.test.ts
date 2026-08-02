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

  it("wires a range switcher into a reactive useSerpTrend call", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppSerpRangeSwitcher");
    expect(source).toContain("useSerpTrend(projectId, () => SERP_RANGE_DAYS[range.value])");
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
