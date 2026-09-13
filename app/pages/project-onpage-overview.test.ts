import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/onpage/index.vue";
const source = () => readFileSync(pagePath, "utf8");

describe("OnPage Übersicht", () => {
  it("puts the Verlauf chart directly under the KPI rows, like every other board", () => {
    const page = source();
    const httpGrid = page.indexOf("card in qualityCards");
    const chart = page.indexOf("AppPrototypeTrendChart");
    const cwv = page.indexOf("AppCwvDistribution");

    expect(httpGrid).toBeGreaterThan(-1);
    expect(chart).toBeGreaterThan(httpGrid);
    expect(cwv).toBeGreaterThan(chart);
  });

  it("makes every KPI tile a chart series selector", () => {
    const page = source();

    expect(page).toContain("useChartMetricPreferences(");
    expect(page).toContain("PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY");
    // Every KPI row — lifecycle, HTTP and quality (errors, CWV, sitemap).
    expect(page.match(/@toggle="toggleMetric\(card\.key\)"/g)).toHaveLength(3);
    for (const key of [
      "httpErrors",
      "cwvGoodPct",
      "lcpP75",
      "inpP75",
      "clsP75",
      "sitemapCoveragePct",
    ]) {
      expect(page).toContain(`key: "${key}"`);
    }
  });

  it("shows an empty state instead of a line back to zero before the first rollup", () => {
    const page = source();

    expect(page).toContain("hasSeries");
    expect(page).toContain("Noch keine OnPage-Historie");
  });

  it("takes the series from the rollup, never from a live event replay", () => {
    expect(source()).toContain("/onpage-trend?");
    expect(source()).not.toContain("page_state_events");
  });

  it("has no second crawl-history chart duplicating the Verlauf", () => {
    // The big chart already carries pages and errors with axes and selection.
    expect(source()).not.toContain("Crawl-Historie");
  });
});
