import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/search-console/index.vue";
const source = () => readFileSync(pagePath, "utf8");
const overview = () =>
  readFileSync("app/pages/project/[project]/index.vue", "utf8");

describe("Search Console Übersicht", () => {
  it("drives the chart from the KPI tiles and remembers the selection per board", () => {
    const page = source();

    expect(page).toContain("useChartMetricPreferences(");
    expect(page).toContain(
      "PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY",
    );
    expect(page).toContain("AppChartSeriesLegend");
  });

  it("offers Zeitraum and Land only", () => {
    const page = source();

    expect(page).toContain("AppPrototypeDateRangeFilter");
    expect(page).toContain("PROJECT_PERFORMANCE_COUNTRY_OPTIONS");
    // searchType/device are in the shared filter shape but nothing reads them
    // server-side, so they must not be rendered as controls.
    expect(page).not.toContain("PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS");
    expect(page).not.toContain("PROJECT_PERFORMANCE_DEVICE_OPTIONS");
  });

  it("takes both diagnosis cards from the server-side aggregation", () => {
    const page = source();

    // Bucketing the capped queries list client-side would describe only its
    // top 500 rows by clicks — biased high, and missing the long tail the
    // opportunities card exists to surface.
    expect(page).toContain("/query-insights?");
    expect(page).toContain("insights.value.positionBuckets");
    expect(page).toContain("insights.value.opportunities");
    expect(page).not.toContain(
      "queries.value.filter((query) => query.position",
    );
  });

  it("leaves an opportunity row unlinked when it has no keyword_queries row", () => {
    expect(source()).toContain("row.id\n      ?");
  });

  it("owns the keyword groups table, which the Overall board no longer carries", () => {
    expect(source()).toContain("Keyword-Gruppen");
    expect(overview()).not.toContain("Keyword-Gruppen mit Trend");
  });
});
