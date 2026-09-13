import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/serp-tracking/rankings/index.vue";

describe("SERP rankings list route", () => {
  it("redirects to the SERP overview it was merged into, keeping the query", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("redirect:");
    expect(source).toContain('to.path.replace(/\\/rankings\\/?$/, "")');
    expect(source).toContain("query: to.query");
  });
});
