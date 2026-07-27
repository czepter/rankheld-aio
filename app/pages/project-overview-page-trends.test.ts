import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const overviewSource = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/index.vue"),
    "utf8",
  );
// overview.get.ts was reduced to a thin session/serialization adapter by the
// sub-project 2 service-layer refactor; the page-identity mapping this test
// protects (carrying `title` through so the top-pages card can fall back to
// a display URL) moved into server/services/performance/overview.ts. See
// server/api/projects-index-freshness.test.ts for the same pattern.
const overviewServiceSource = () =>
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../server/services/performance/overview.ts",
    ),
    "utf8",
  );

describe("project overview page trends", () => {
  it("shows discovered page titles before falling back to display URLs", () => {
    const source = overviewSource();

    expect(source).toContain("page.title ?? displayUrl(page.url)");
    expect(source).not.toContain("page: displayUrl(page.url)");
  });

  it("passes discovered page titles through overview top pages", () => {
    expect(overviewServiceSource()).toContain("title: page.title");
  });
});
