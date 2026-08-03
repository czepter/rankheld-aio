import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";

describe("SERP keyword detail page", () => {
  it("feeds the trend chart only the exactRank metric on a fixed inverted axis", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toMatch(/:selected-metrics="\['exactRank'\]"/);
  });

  it("renders the GSC reality-check comparison and the SERP snapshot", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("gscAvgPosition");
    expect(source).toContain("AppSerpSnapshotList");
  });

  it("uses useKeywordRankingDetail for data loading", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankingDetail(");
  });

  it("reuses the exact GSC date-range/compare mechanism instead of a second, SERP-only picker", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("normalizeProjectPerformanceFilters(");
    expect(source).not.toContain("AppSerpRangeSwitcher");
  });

  it("shows a period-over-period avgPosition delta on the avg KPI", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("avgPositionDelta");
  });

  it("shows feature ownership, not just presence", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":ownership=");
    expect(source).toContain("featureOwnership");
  });
});
