import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("./AppSidebar.vue", import.meta.url)),
  "utf8",
);

describe("AppSidebar four-section nav", () => {
  it("has exactly the four area section labels", () => {
    for (const label of [
      '"DASHBOARD"',
      '"SEARCH CONSOLE"',
      '"SERP TRACKING"',
      '"ANNOTATIONEN"',
    ]) {
      expect(source).toContain(`label: ${label}`);
    }
    for (const old of ['"ÜBERBLICK"', '"ANALYSE"', '"PROJEKT"']) {
      expect(source).not.toContain(`label: ${old}`);
    }
  });

  it("links search console items under the search-console folder", () => {
    for (const path of [
      "/search-console/queries",
      "/search-console/groups",
      "/search-console/pages",
      "/search-console/pages/groups",
      "/search-console/sitemaps",
      "/search-console/cwv",
    ]) {
      expect(source).toContain(path);
    }
  });

  it("links serp tracking items under the serp-tracking folder", () => {
    for (const path of [
      "/serp-tracking/rankings",
      "/serp-tracking/keywords",
      "/serp-tracking/keywords/groups",
      "/serp-tracking/competitors",
      "/serp-tracking/settings",
    ]) {
      expect(source).toContain(path);
    }
    expect(source).not.toContain("/settings/serp-tracking");
  });

  it("keeps project settings in the bottom nav, not in a section", () => {
    expect(source).toContain("Projekt-Einstellungen");
  });
});
