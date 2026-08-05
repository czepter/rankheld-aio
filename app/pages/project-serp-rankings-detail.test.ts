import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";

describe("SERP keyword detail page", () => {
  // The KPI cards now drive the chart (toggleChartMetric), the same pattern
  // as rankings/index.vue — so the chart's selected metrics are no longer a
  // fixed literal, they track whichever selectable cards are toggled on.
  // exactRank stays the default (mirrors the old fixed-axis behaviour).
  it("feeds the trend chart the interactively selected KPI metrics, defaulting to exactRank", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain('ref<PerformanceChartMetric[]>(["exactRank"])');
    expect(source).toMatch(/:selected-metrics="selectedChartMetrics"/);
  });

  // The Realitäts-Check card is gone (see project-serp-keyword-detail.test.ts),
  // but the GSC average itself still surfaces — as a caption line beside the
  // real rank, via detail.gscAvgPosition.
  it("still surfaces the GSC average position, and the SERP snapshot", () => {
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

  it("uses the feature block's page position for ownedFeatures, not the block-internal item rank", () => {
    // item.rank is a citation/listing index inside its own block, not a SERP
    // position — the same false-position claim serp-snapshot-merge.ts
    // refuses to make. blockRankAbsolute is the real page position (or null
    // when unknown, in which case no position claim is shown at all).
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("byType.set(item.type, item.blockRankAbsolute)");
    expect(source).not.toContain("byType.set(item.type, item.rank)");
  });
});
