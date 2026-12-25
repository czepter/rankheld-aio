import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const page = (path: string) =>
  readFileSync(resolve(import.meta.dirname, "project/[project]", path), "utf8");

describe("project settings routes", () => {
  it("sends the settings root to the Search Console sub-page", () => {
    const source = page("settings/index.vue");
    expect(source).toContain("redirect:");
    expect(source).toContain("/search-console");
    expect(source).toContain("query: to.query");
  });

  it("keeps the old syncs address as a redirect that keeps the query", () => {
    const source = page("settings/syncs.vue");
    expect(source).toContain("redirect:");
    expect(source).toContain('"/search-console"');
    expect(source).toContain("query: to.query");
  });

  it("moves the SERP-tracking settings page under the project settings", () => {
    const source = page("serp-tracking/settings.vue");
    expect(source).toContain("redirect:");
    expect(source).toContain('"/settings/serp-tracking"');
    expect(source).toContain("query: to.query");
  });

  it("renders the sub-navigation and the three sub-pages", () => {
    const parent = page("settings.vue");
    expect(parent).toContain("<NuxtPage");
    expect(parent).toContain("settingsNav.title");
    expect(parent).toContain("settingsNav.searchPerformance");
    for (const entry of ["SERP Tracking", "settingsNav.project"]) {
      expect(parent).toContain(entry);
    }
  });
});
