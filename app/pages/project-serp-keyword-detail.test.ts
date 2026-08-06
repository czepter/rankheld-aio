import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath =
  "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";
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
    expect(source).not.toMatch(
      /<div class="prototype-card p-4">\s*<AppPrototypeTrendChart/,
    );
  });

  it("renders eight KPI cards, each answering a different question", () => {
    // Pin the actual count and identity of kpiCards' entries, not just that
    // some of their translation keys appear somewhere in the file — a
    // substring-only check stays green even if two cards (e.g. current/avg)
    // are dropped, as long as the other five keys remain.
    const cardKeys = [...source.matchAll(/key: "(\w+)"/g)].map((m) => m[1]);
    expect(cardKeys).toEqual([
      "current",
      "avg",
      "bestWorst",
      "range",
      "competitors",
      "movement",
      "volume",
      "features",
    ]);
    expect(source).toContain("kpi.current");
    expect(source).toContain("kpi.avg");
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
    // Pin actual nesting, not three independent substring checks — those
    // stayed green even if AppKeywordTrackingPanel was left inline in the
    // page body while an unrelated empty <Dialog> existed elsewhere.
    expect(source).toContain('v-model:open="trackingDialogOpen"');
    const dialogOpenIndex = source.indexOf("<Dialog ");
    const panelIndex = source.indexOf("<AppKeywordTrackingPanel");
    const dialogCloseIndex = source.indexOf("</Dialog>");
    expect(dialogOpenIndex).toBeGreaterThan(-1);
    expect(panelIndex).toBeGreaterThan(dialogOpenIndex);
    expect(dialogCloseIndex).toBeGreaterThan(panelIndex);
  });

  it("drops the Realitäts-Check card — GSC average becomes a line beside the rank", () => {
    expect(source).not.toContain("gscComparisonTitle");
    expect(source).not.toContain("gscComparison");
  });

  it("surfaces a failed track-competitor POST instead of failing silently", () => {
    // Same try/catch + errorMessage + role="alert" pattern as
    // serp-tracking/keywords/groups/index.vue — pin that the POST is
    // actually wrapped, not just that the words exist somewhere.
    expect(source).toMatch(
      /try\s*{\s*await \$fetch\(`\/api\/projects\/\$\{encodeURIComponent\(projectId\)\}\/competitors`/,
    );
    expect(source).toContain(
      'trackCompetitorError.value = t("serp.detail.snapshot.trackCompetitorError")',
    );
    expect(source).toContain('role="alert"');
    expect(source).toContain('@track-competitor="onTrackCompetitor"');
  });

  it("lays the page out in two stages", () => {
    // Stage 1 (chart) lost its 210px rank-number column when the duplicate
    // rank card was dropped (see 076a6deb) — "current" already surfaces
    // that value as a KPI card. Stage 1 is now full-width and unwrapped (no
    // vestigial single-child grid around the chart); stage 2 (SERP +
    // competitor rail) keeps its two-column grid.
    expect(source).not.toMatch(
      /<div class="grid gap-4">\s*<AppPrototypeTrendChart/,
    );
    expect(source).toContain("xl:grid-cols-[1fr_290px]");
  });

  it("refuses to deselect the last chart metric instead of reimplementing the guard inline", () => {
    // Exactly one KPI card (exactRank) is selectable, so a naive
    // includes/filter toggle can empty selectedChartMetrics on one click —
    // normalizePerformanceMetrics then falls back to ["clicks",
    // "impressions"], drawing chartTrend's placeholder `clicks: 0` as a real
    // series. togglePerformanceMetric already guards against emptying the
    // last metric; reuse it instead of reimplementing the guard.
    expect(source).toContain("togglePerformanceMetric(");
    expect(source).not.toMatch(
      /selectedChartMetrics\.value\.includes\(metric\)\s*\?\s*selectedChartMetrics\.value\.filter/,
    );
  });

  it("shows the GSC average position as a caption on the current-rank card", () => {
    const currentCardIndex = source.indexOf('key: "current"');
    const avgCardIndex = source.indexOf('key: "avg"');
    expect(currentCardIndex).toBeGreaterThan(-1);
    expect(avgCardIndex).toBeGreaterThan(currentCardIndex);
    const currentCardSource = source.slice(currentCardIndex, avgCardIndex);
    expect(currentCardSource).toContain("d.gscAvgPosition");
    expect(currentCardSource).toContain("serp.detail.gscAvgInline");
  });

  it("does not claim a measured SERP movement when there is no earlier snapshot to compare against", () => {
    const movementCardIndex = source.indexOf('key: "movement"');
    const volumeCardIndex = source.indexOf('key: "volume"');
    expect(movementCardIndex).toBeGreaterThan(-1);
    expect(volumeCardIndex).toBeGreaterThan(movementCardIndex);
    const movementCardSource = source.slice(movementCardIndex, volumeCardIndex);
    expect(movementCardSource).toContain("s.previousMeasuredAt !== null");
    expect(movementCardSource).toContain('"—"');
  });

  it("hides the competitor rail card entirely when the project tracks no competitors", () => {
    expect(source).toContain("snapshot.competitors.length > 0");
  });
});
