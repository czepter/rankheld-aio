import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue";

describe("SERP keyword detail page", () => {
  it("feeds the trend chart only the exactRank metric on a fixed inverted axis", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toMatch(/:selected-metrics="\['exactRank'\]"/);
  });

  it("renders the GSC reality-check comparison and the SERP snapshot", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("gscAvgPosition");
    expect(source).toContain("AppSerpSnapshotList");
  });

  it("uses useKeywordRankingDetail for data loading", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankingDetail(");
  });

  it("wires the range switcher instead of leaving range dead", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppSerpRangeSwitcher");
    expect(source).toContain("normalizeSerpRange(route.query.range)");
  });

  it("shows feature ownership, not just presence", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":ownership=");
    expect(source).toContain("featureOwnership");
  });
});
