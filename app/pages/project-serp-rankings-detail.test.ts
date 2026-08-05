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

  it("renders the GSC delta as a signed number, not the arrow-prefixed trend format", () => {
    // formatTrendChange's ↑/↓ means improved/worsened elsewhere in this UI;
    // a bare arithmetic difference labelled "Differenz" doesn't carry that
    // meaning and shouldn't borrow the glyph.
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("formatSignedNumber(gscComparison.delta)");
    expect(source).not.toContain("formatTrendChange(gscComparison.delta)");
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
