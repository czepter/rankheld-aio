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

  // Decision record, superseding the one from the previous redesign:
  // PerformanceTrendPoint.clicks is optional now, so a day without GSC data
  // can leave the field out instead of being forced to claim zero clicks.
  // That removes the reason the mapping was deleted rather than wired up.
  it("charts the GSC clicks it loads instead of throwing them away", () => {
    expect(source).toContain("clicks: point.gscClicks ?? undefined");
    expect(source).not.toMatch(/clicks:\s*0/);
  });

  // Same trap RankDeltaCell documents: `change` is previous - current
  // (ranking-shapes.ts aggregateRankHistory), so positive already means
  // improved. `lowerIsBetter: true` on top of it painted a 16 → 20 drop
  // green. avgPositionDelta is a raw current - comparison difference and
  // does still need the flag.
  it("does not double-invert the already-signed rank change", () => {
    expect(source).toContain("metricChangeTone(d.change ?? undefined)");
    expect(source).not.toMatch(/metricChangeTone\(d\.change[^)]*lowerIsBetter/s);
    expect(source).toMatch(
      /metricChangeTone\(d\.avgPositionDelta \?\? undefined, \{\s*lowerIsBetter: true,\s*\}\)/,
    );
  });

  it("shows only the SERP features actually present, collapsing the rest", () => {
    expect(source).toContain("presentFeatures");
    expect(source).toContain("absentFeatureCount");
    expect(source).not.toContain("const serpFeatureFlags");
  });

  it("lists compare_sites among the features it shows as present or absent", () => {
    const flags = source.match(
      /const SERP_FEATURE_FLAGS: SerpFeatureFlag\[\] = \[([^\]]*)\]/,
    )?.[1];
    expect(flags).toContain('"compare_sites"');
  });

  it("names owned features by their label, not by the raw flag key", () => {
    const start = source.indexOf(
      'v-for="([flag, rank], index) in ownedFeatures"',
    );
    expect(start).toBeGreaterThan(-1);
    const line = source.slice(start, source.indexOf("</p>", start));
    expect(line).toContain("{{ SERP_FEATURE_LABELS[flag]");
    expect(line).not.toMatch(/\{\{\s*flag\b/);
    expect(source).toContain(
      'import { SERP_FEATURE_LABELS } from "~/utils/serp-feature-labels";',
    );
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

  it("renders nine KPI cards, each answering a different question", () => {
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
      "gscClicks",
    ]);
    expect(source).toContain("kpi.current");
    expect(source).toContain("kpi.avg");
  });

  it("merges best and worst onto one card — it is one span, not two values", () => {
    expect(source).toContain("kpi.bestWorst");
    expect(source).not.toContain('key: "worst"');
  });

  it("cards drive the chart, matching the rankings page", () => {
    // Asserted `:selectable=` before, which pinned the binding syntax rather
    // than the behaviour: once every card became selectable the attribute
    // stopped being bound at all, and a correct page failed the test.
    //
    // A bare `toContain("selectable")` would still pass if the prop were
    // dropped entirely — this file's own prose ("every card is selectable")
    // contains that substring. Anchor on the actual AppMetricCard block
    // instead, so removing the prop line breaks the match; keep the
    // `:selected` binding's own expression asserted separately, so a
    // regression that rebinds it to something else (e.g. a stale
    // `card.metric !== null`) still fails.
    expect(source).toMatch(/\n\s*selectable\n\s*:selected="/);
    expect(source).toContain(
      ':selected="selectedChartMetrics.includes(card.metric)"',
    );
    expect(source).toContain("toggleChartMetric(card.metric)");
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
    // Every KPI card is selectable now, so the empty selection is reached by
    // deselecting all nine rather than by a single click — but the guard is
    // the same. normalizePerformanceMetrics falls back to
    // ["clicks", "impressions"] for an empty selection, and impressions has
    // no series on this page, so an emptied selection would draw nothing.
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

  it("says on the average card how many measured days the average rests on", () => {
    const avgCardIndex = source.indexOf('key: "avg"');
    const bestWorstCardIndex = source.indexOf('key: "bestWorst"');
    expect(avgCardIndex).toBeGreaterThan(-1);
    expect(bestWorstCardIndex).toBeGreaterThan(avgCardIndex);
    const avgCardSource = source.slice(avgCardIndex, bestWorstCardIndex);
    expect(avgCardSource).toContain("caption: serpFoundRateCaption(d, t)");
    expect(source).toContain(
      'import { serpFoundRateCaption } from "~/utils/serp-found-rate";',
    );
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

  it("gives every card the colour of the series it toggles", () => {
    expect(source).toContain(':accent-color="metricColor(card.metric)"');
    expect(source).toContain("getPerformanceMetricDefinition");
  });

  it("closes the grid at three columns so nine cards leave no ragged row", () => {
    expect(source).toContain("md:grid-cols-3");
    expect(source).not.toContain("md:grid-cols-4");
  });

  it("selects every card, with no card left without a metric", () => {
    expect(source).not.toContain("metric: null");
    expect(source).not.toContain(':selectable="card.metric !== null"');
  });

  it("sums GSC clicks over the selected range rather than reusing the 28-day overlay", () => {
    // detail.gscClicks is a deliberately fixed rolling 28-day window
    // (server/services/serp/detail.ts). A card whose click matches a series
    // over the selected range must report that same range.
    const cardIndex = source.indexOf('key: "gscClicks"');
    expect(cardIndex).toBeGreaterThan(-1);
    expect(source).toContain("rangeGscClicks");
  });

  it("remembers the metric selection and the chart scale across visits", () => {
    expect(source).toContain(
      "PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY",
    );
    expect(source).toContain(
      "PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY",
    );
    expect(source).toContain("/api/user/properties/");
    expect(source).toContain(':aria-busy="selectedChartMetricsPending"');
  });

  it("starts on the exact rank rather than the shared clicks-and-impressions default", () => {
    // normalizePerformanceMetrics falls back to ["clicks", "impressions"] for
    // an empty stored value. impressions has no series on this page, so the
    // fallback has to be overridden with this page's own default.
    expect(source).toContain("DEFAULT_SERP_KEYWORD_DETAIL_METRICS");
    expect(source).toMatch(
      /DEFAULT_SERP_KEYWORD_DETAIL_METRICS\s*=\s*\[\s*"exactRank"/,
    );
  });
});
