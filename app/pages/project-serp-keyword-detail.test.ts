import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import de from "../../i18n/locales/de";

const read = (path: string) => readFileSync(path, "utf8");

const pagePath =
  "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";
const page = read(pagePath);
const view = read("app/components/app/KeywordDetailView.vue");
const model = read("app/utils/keyword-detail-model.ts");
const features = read("app/components/app/KeywordDetailFeatures.vue");
const trackingDialog = read(
  "app/components/app/KeywordDetailTrackingDialog.vue",
);
const rail = read("app/components/app/KeywordCompetitorRail.vue");

describe("SERP keyword detail", () => {
  it("renders the shared keyword view for its tracked keyword", () => {
    expect(page).toContain("<AppKeywordDetailView");
    expect(page).toContain('source="tracked"');
    expect(page).toContain("route.params.keyword");
  });

  it("dates the best and worst positions instead of showing bare numbers", () => {
    expect(model).toContain("bestPositionDate");
    expect(model).toContain("worstPositionDate");
    expect(model).toContain("detail.keyword.facts.onDay");
  });

  // PerformanceTrendPoint.clicks is optional, so a day without GSC data can
  // stay empty instead of being forced to claim zero clicks.
  it("charts the GSC clicks it loads without filling gaps with zero", () => {
    expect(model).toContain("value: point.gscClicks");
    expect(model).not.toMatch(/gscClicks\s*(\?\?|\|\|)\s*0/);
  });

  // `change` is previous - current (ranking-shapes.ts aggregateRankHistory),
  // so positive already means improved.
  it("does not double-invert the already-signed rank change", () => {
    expect(model).toContain("formatRankChange(t, detail.change)");
    expect(model).toContain("deltaTone(detail.change)");
    expect(model).not.toMatch(/deltaTone\(detail\.change[^)]*lowerIsBetter/s);
  });

  it("shows only the SERP features actually present, collapsing the rest", () => {
    expect(features).toContain("presentFeatures");
    expect(features).toContain("absentFeatures.length");
    expect(features).toContain("showAbsentFeatures");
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
    for (const source of [view, model]) {
      expect(source).not.toContain("gscComparison");
    }
  });

  it("moves tracking configuration into a dialog, out of the page body", () => {
    const dialogOpenIndex = trackingDialog.indexOf("<Dialog ");
    const panelIndex = trackingDialog.indexOf("<AppKeywordTrackingPanel");
    const dialogCloseIndex = trackingDialog.indexOf("</Dialog>");
    expect(dialogOpenIndex).toBeGreaterThan(-1);
    expect(panelIndex).toBeGreaterThan(dialogOpenIndex);
    expect(dialogCloseIndex).toBeGreaterThan(panelIndex);
    expect(view).toContain('v-model:open="trackingDialogOpen"');
    expect(view).not.toContain("<AppKeywordTrackingPanel");
  });

  it("surfaces a failed tracking change instead of failing silently", () => {
    expect(trackingDialog).toMatch(/try\s*{\s*await \$fetch\(/);
    expect(trackingDialog).toContain('t("detail.keyword.tracking.error")');
    expect(trackingDialog).toContain('role="alert"');
  });

  it("surfaces a failed track-competitor POST instead of failing silently", () => {
    expect(view).toMatch(
      /try\s*{\s*await \$fetch\(`\$\{base\}\/competitors`, \{ method: "POST"/,
    );
    expect(view).toContain('t("serp.detail.snapshot.trackCompetitorError")');
    expect(view).toContain('role="alert"');
    expect(view).toContain('@track-competitor="onTrackCompetitor"');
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
    const movement = model.slice(model.indexOf('"movement",\n'));
    expect(movement).toContain("snapshot.previousMeasuredAt !== null");
    expect(movement).toContain('"—"');
  });

  it("hides the competitor rail entirely when the project tracks no competitors", () => {
    expect(rail).toContain('<div v-if="competitors.length > 0">');
  });

  it("keeps the GSC average position of the tracking among the facts", () => {
    expect(model).toContain("detail.gscAvgPosition");
    expect(de.detail.keyword.facts.gscAvgPosition).toContain("Search Console");
  });

  it("offers tracking only where the list answered that there is none", () => {
    expect(view).toContain("!trackedList.error.value");
    expect(view).toMatch(/untracked && !synthetic/);
  });

  it("never shows a failed request as a missing keyword", () => {
    expect(view).toContain('return detailError.value ? "error" : "loading"');
    expect(view).toContain('kind="error"');
  });
});

describe("keyword detail heading", () => {
  it("says not found only when the keyword is missing", () => {
    expect(view).toMatch(
      /state\.value === "notfound"\s*\? "detail\.keyword\.notFoundTitle"\s*: "detail\.keyword\.title"/,
    );
    expect(view.match(/detail\.keyword\.notFoundTitle/g)).toHaveLength(1);
    expect(de.detail.keyword.title).toBe("Keyword");
  });
});
