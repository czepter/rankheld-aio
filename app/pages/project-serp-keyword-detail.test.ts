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
    expect(source).not.toContain("gscClicks");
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

  it("still shows the GSC delta, as a signed number rather than a sentence", () => {
    // formatTrendChange's ↑/↓ means improved/worsened elsewhere in this UI —
    // a bare arithmetic difference labelled "Differenz" doesn't carry that
    // meaning, so this uses formatSignedNumber instead (see
    // project-serp-rankings-detail.test.ts for the dedicated coverage).
    expect(source).toContain("gscComparison");
    expect(source).toContain("formatSignedNumber(gscComparison");
  });

  it("passes a real date-range-label to the chart instead of the hardcoded default", () => {
    expect(source).toContain(":date-range-label=");
    expect(source).toContain("chartDateRangeLabel");
  });

  it("does not wrap the chart in a second card — the chart is already one", () => {
    expect(source).not.toMatch(/<div class="prototype-card p-4">\s*<AppPrototypeTrendChart/);
  });
});
