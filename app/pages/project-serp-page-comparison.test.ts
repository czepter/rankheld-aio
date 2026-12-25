import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { englishT, germanT } from "../test/locale-t";

const read = (path: string) => readFileSync(path, "utf8");

const dir = "app/pages/project/[project]/serp-tracking/rankings/[keyword]";
const page = read(`${dir}/page-comparison.vue`);
const detail = read(`${dir}/index.vue`);

describe("page comparison route", () => {
  it("nests under the keyword, next to its detail page", () => {
    expect(detail).toContain("<AppKeywordDetailView");
  });

  it("reads the project and the tracked keyword from the route", () => {
    expect(page).toContain("route.params.project");
    expect(page).toContain("route.params.keyword");
  });

  it("is an authenticated app page titled Seitenvergleich", () => {
    expect(page).toContain('middleware: "auth"');
    expect(page).toContain('layout: "app"');
    expect(page).toContain('title: "pageComparison.title"');
    expect(germanT("pageComparison.title")).toBe("Seitenvergleich");
    expect(englishT("pageComparison.title")).toBe("Page comparison");
  });

  it("renders only the view and hands it the ids", () => {
    expect(page).toContain("<AppPageComparisonView");
    expect(page).toContain(':project-id="projectId"');
    expect(page).toContain(':tracked-id="trackedId"');
    expect(page).not.toContain("useKeywordDetailPage");
  });

  it("uses no native select", () => {
    expect(page).not.toContain("<select");
  });
});

describe("page comparison composable", () => {
  const composable = read("app/composables/usePageComparison.ts");

  it("asks the routes of the backend", () => {
    expect(composable).toContain("tracked-keywords/");
    expect(composable).toContain("/page-comparisons");
    expect(composable).toContain("/positions");
    expect(composable).toContain("?terms=all");
  });

  it("never polls on the server", () => {
    expect(composable).toContain("import.meta.server");
  });
});
