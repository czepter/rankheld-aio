import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const view = readFileSync("app/components/app/KeywordDetailView.vue", "utf8");
const model = readFileSync("app/utils/keyword-detail-model.ts", "utf8");

describe("SERP keyword detail: similar-sites presence", () => {
  it("mounts the track directly below the chart", () => {
    expect(view).toMatch(
      /<AppDetailChartCard[\s\S]*?\/>\s*<\/RhDetailKpiStrip>\s*<AppSerpCompareSitesTrack\s+v-if="detail"\s+class="mt-\[22px\]"\s+:history="history"\s+\/>/,
    );
  });

  it("mounts the tile after the SERP features card", () => {
    const features = view.indexOf("<AppKeywordDetailFeatures");
    const tile = view.indexOf("<AppSerpCompareSitesTile");
    expect(features).toBeGreaterThan(-1);
    expect(tile).toBeGreaterThan(features);
    expect(view).toMatch(
      /<AppSerpCompareSitesTile\s*v-if="detail"\s*:summary="detail\.compareSites"/,
    );
  });

  it("never puts a block value on the chart", () => {
    const start = model.indexOf("export function keywordChartMetrics");
    const metrics = model.slice(start, model.indexOf("const withNote", start));
    expect(start).toBeGreaterThan(-1);
    expect(metrics).not.toContain("compareSites");
  });

  /* The value itself is covered in keyword-detail-model.test.ts. */
  it("classifies the latest measurement before it names the block", () => {
    expect(model).toMatch(
      /classifyPresence\(\s*detail\.position,\s*detail\.compareSites\.latest\?\.ownPosition \?\? null,\s*\) === "block"/,
    );
  });
});
