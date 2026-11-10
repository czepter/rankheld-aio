import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The nav lives in the composable so the sidebar and the header breadcrumb
// share one definition; AppSidebar only renders it.
const source = readFileSync(
  fileURLToPath(new URL("../../composables/useAppNav.ts", import.meta.url)),
  "utf8",
);

describe("AppSidebar five-section nav", () => {
  it("has exactly the five area section labels", () => {
    // The wording lives in i18n/locales; the composable names the keys.
    for (const key of [
      "nav.groups.dashboard",
      "nav.groups.searchConsole",
      "nav.groups.serpTracking",
      "nav.groups.onpage",
      "nav.groups.annotations",
    ]) {
      expect(source).toContain(`navGroup("${key}"`);
    }
    for (const old of ['"ÜBERBLICK"', '"ANALYSE"', '"PROJEKT"']) {
      expect(source).not.toContain(`label: ${old}`);
    }
  });

  it("links search console items under the search-console folder", () => {
    for (const path of [
      "/search-console/queries",
      "/search-console/pages",
      "/search-console/groups",
    ]) {
      expect(source).toContain(path);
    }
  });

  it("links onpage items under the onpage folder", () => {
    for (const path of [
      "/onpage/pages",
      "/onpage/pages/groups",
      "/onpage/sitemaps",
    ]) {
      expect(source).toContain(path);
    }
    expect(source).not.toContain("/onpage/cwv");
  });

  it("links serp tracking items under the serp-tracking folder", () => {
    for (const path of [
      "/serp-tracking`",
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
    expect(source).toContain("nav.bottom.projectSettings");
  });
});
