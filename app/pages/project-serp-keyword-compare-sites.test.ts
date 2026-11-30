import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue",
  "utf8",
);

describe("SERP keyword detail: similar-sites presence", () => {
  it("mounts the track directly below the chart", () => {
    expect(source).toMatch(
      /<AppPrototypeTrendChart[\s\S]*?\/>\s*<AppSerpCompareSitesTrack :history="history\?\.history \?\? \[\]" \/>/,
    );
  });

  it("mounts the tile after the SERP features card", () => {
    const features = source.indexOf("serp.detail.featuresTitle");
    const tile = source.indexOf("<AppSerpCompareSitesTile");
    expect(features).toBeGreaterThan(-1);
    expect(tile).toBeGreaterThan(features);
    expect(source).toMatch(
      /<AppSerpCompareSitesTile\s*v-if="detail"\s*:summary="detail\.compareSites"/,
    );
  });

  it("never puts a block value on the chart", () => {
    const start = source.indexOf("const chartTrend");
    const trend = source.slice(start, source.indexOf("const dateRange", start));
    expect(start).toBeGreaterThan(-1);
    expect(trend).not.toContain("compareSites");
  });

  it("captions the current card on a block-only latest measurement, value unchanged", () => {
    const card = source.slice(
      source.indexOf('key: "current"'),
      source.indexOf('key: "avg"'),
    );
    expect(card).toContain('value: d.position ?? "—"');
    expect(card).toMatch(
      /classifyPresence\(\s*d\.position,\s*d\.compareSites\.latest\?\.ownPosition \?\? null,\s*\) === "block"\s*\? t\("serp\.compareSites\.inBlock"\)/,
    );
    expect(card).toContain('.join(" · ")');
    expect(card).toContain('metric: "exactRank"');
  });
});
