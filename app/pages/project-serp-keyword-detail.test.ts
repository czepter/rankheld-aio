import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";
const source = readFileSync(pagePath, "utf8");

describe("SERP keyword detail", () => {
  it("dates the best and worst positions instead of showing bare numbers", () => {
    expect(source).toContain("bestPositionDate");
    expect(source).toContain("worstPositionDate");
    expect(source).toContain("extremeCaption");
  });

  // Decision record: PerformanceTrendPoint.clicks is a required `number` in
  // shared/utils/project-performance-chart.ts, consumed by
  // app/pages/project/[project]/search-console/keywords/[query].vue, which
  // does `point.clicks / point.impressions` assuming it is always a number.
  // Widening the field to `number | undefined` would break that call site's
  // typecheck. RankHistoryPoint.gscClicks is `number | null` and null must
  // never be coerced to 0 (that draws a false zero on days with no GSC
  // data). Since neither "coerce to 0" nor "widen the shared type" is safe,
  // the dead mapping is deleted outright instead of wired up incorrectly.
  it("does not map the GSC clicks field into chart data it cannot render correctly", () => {
    expect(source).not.toMatch(/clicks:\s*point\.gscClicks/);
  });

  it("shows only the SERP features actually present, collapsing the rest", () => {
    expect(source).toContain("presentFeatures");
    expect(source).toContain("absentFeatureCount");
    expect(source).not.toContain("const serpFeatureFlags");
  });

  it("removes the GSC reality-check methodology prose", () => {
    expect(source).not.toContain("gscComparisonSubtitle");
    expect(source).not.toContain("gscComparisonDeltaBetter");
    expect(source).not.toContain("gscComparisonDeltaWorse");
    expect(source).not.toContain("gscComparisonDeltaSame");
    expect(source).not.toContain("gscComparisonMessage");
  });

  it("passes a real date-range-label to the chart instead of the hardcoded default", () => {
    expect(source).toContain(":date-range-label=");
    expect(source).toContain("chartDateRangeLabel");
  });

  it("does not wrap the chart in a second card — the chart is already one", () => {
    expect(source).not.toMatch(/<div class="prototype-card p-4">\s*<AppPrototypeTrendChart/);
  });

  it("renders eight KPI cards, each answering a different question", () => {
    expect(source).toContain("kpi.range");
    expect(source).toContain("kpi.competitorsOnSerp");
    expect(source).toContain("kpi.serpMovement");
    expect(source).toContain("kpi.searchVolume");
    expect(source).toContain("kpi.serpFeatures");
  });

  it("merges best and worst onto one card — it is one span, not two values", () => {
    expect(source).toContain("kpi.bestWorst");
    expect(source).not.toContain('key: "worst"');
  });

  it("cards drive the chart, matching the rankings page", () => {
    expect(source).toContain(":selectable=");
    expect(source).toContain("toggleChartMetric");
  });

  it("moves tracking configuration into a dialog, out of the page body", () => {
    expect(source).toContain("trackingDialogOpen");
    expect(source).toContain("<Dialog");
    expect(source).toContain("AppKeywordTrackingPanel");
  });

  it("drops the Realitäts-Check card — GSC average becomes a line beside the rank", () => {
    expect(source).not.toContain("gscComparisonTitle");
    expect(source).not.toContain("gscComparison");
  });

  it("lays the page out in two stages", () => {
    expect(source).toContain("md:grid-cols-[210px_1fr]");
    expect(source).toContain("xl:grid-cols-[1fr_290px]");
  });
});
