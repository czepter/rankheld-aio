import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/index.vue";

describe("SERP rankings list upgrade", () => {
  it("makes rows clickable to the keyword detail route", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain(":row-to=");
    expect(source).toContain("/rankings/");
  });

  it("maps rank buckets onto the three-segment distribution bar", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("AppPrototypeDistributionBar");
    expect(source).toContain(":good=");
    expect(source).toContain(":needs-improvement=");
    expect(source).toContain(":poor=");
  });

  it("uses useKeywordRankings instead of a page-local useAsyncData fetch", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useKeywordRankings(");
  });
});
