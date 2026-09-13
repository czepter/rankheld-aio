import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/index.vue";
const source = () => readFileSync(pagePath, "utf8");

describe("SERP Übersicht", () => {
  it("drives the chart from the KPI tiles like every other board", () => {
    expect(source()).toContain("useSerpKpiCards(");
    // Selection state and its persistence live in the shared composable, so
    // every board toggles series the same way and remembers it per board.
    expect(source()).toContain("useChartMetricPreferences(");
    expect(source()).toContain(
      "PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY",
    );
    expect(source()).toContain(':selectable="card.metric !== null"');
  });

  it("reuses the shared date-range filter and no dimension the SERP pipeline lacks", () => {
    const page = source();

    expect(page).toContain("AppPrototypeDateRangeFilter");
    expect(page).toContain("normalizeProjectPerformanceFilters(");
    // device/country/searchType are part of the shared filter shape but the
    // SERP pipeline has no such dimension — they must not become controls.
    expect(page).not.toContain("AppPrototypeSelectFilter");
  });

  it("labels the rank distribution and features with the day they were measured", () => {
    const page = source();

    expect(page).toContain("latestDay.rankBuckets");
    expect(page).toContain("rankBucketsAsOf");
    expect(page).toContain("latestDay.measuredOn");
  });

  it("renders movers with RankDeltaCell so the delta polarity stays shared", () => {
    // TrackedKeywordDto.change is positive-is-better; RankDeltaCell already
    // renders that convention. Re-inverting it here has shipped as a bug once.
    const page = source();

    expect(page).toContain("AppRankDeltaCell");
    expect(page).not.toContain("lowerIsBetter");
  });

  it("shows an empty state instead of empty cards without tracked keywords", () => {
    expect(source()).toContain("AppEmptyState");
    expect(source()).toContain("hasTrackedKeywords");
  });

  it("carries the former rankings dashboard: track dialog and the three trend cards", () => {
    const page = source();

    expect(page).toContain("AppTrackKeywordDialog");
    expect(page).toContain("trend.keywordsTitle");
    expect(page).toContain("trend.pagesTitle");
    expect(page).toContain("trend.groupsTitle");
    expect(page).toContain("/serp-tracking/rankings/");
    expect(page).toContain(":row-to=");
  });

  it("marks which series own the two labelled axes", () => {
    expect(source()).toContain("AppChartSeriesLegend");
  });
});
