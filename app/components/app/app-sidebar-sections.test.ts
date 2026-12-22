import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

// The nav lives in the composable; AppSidebar only renders it.
const source = read("../../composables/useAppNav.ts");
const sidebar = read("AppSidebar.vue");

describe("AppSidebar one-level nav", () => {
  it("has the four foldable area groups", () => {
    // The wording lives in i18n/locales; the composable names the keys.
    for (const key of ["searchConsole", "serpTracking", "research", "onpage"]) {
      expect(source).toContain(`key: "${key}"`);
      expect(source).toContain(`title: t("nav.groups.${key}")`);
    }
  });

  it("lists the areas in the agreed order", () => {
    const places = [
      "nav.dashboard.performance",
      "nav.dashboard.recommendations",
      "nav.groups.searchConsole",
      "nav.groups.serpTracking",
      "nav.groups.research",
      "nav.groups.onpage",
      "nav.dashboard.analytics",
      "nav.groups.annotations",
      "nav.groups.milestones",
      "nav.bottom.projectSettings",
    ].map((key) => source.indexOf(`t("${key}")`));

    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("links research items under the research folder, in this order", () => {
    const paths = [...source.matchAll(/\/research\/([a-z-]+)/g)].map(
      (match) => match[1],
    );

    expect(paths).toEqual([
      "keywords",
      "saved-keywords",
      "serp-preview",
      "questions",
      "domain",
      "competitors",
      "keyword-gap",
      "backlinks",
    ]);
  });

  it("has no upper-case headings", () => {
    expect(source).not.toContain("toLocaleUpperCase");
    expect(sidebar).not.toMatch(/\buppercase\b/);
  });

  it("links search console items under the search-console folder", () => {
    for (const path of [
      "/search-console/queries",
      "/search-console/pages",
      "/search-console/groups",
    ]) {
      expect(source).toContain(path);
    }
    // Striking Distance is a sub-page of Maßnahmen, not a Search Console item.
    expect(source.indexOf("nav.dashboard.strikingDistance")).toBeGreaterThan(
      source.indexOf('key: "recommendations"'),
    );
    expect(source.indexOf("nav.dashboard.strikingDistance")).toBeLessThan(
      source.indexOf('key: "searchConsole"'),
    );
  });

  it("shows the Bing pages under a sub-heading, only for a connected Bing site", () => {
    for (const path of [
      "/search-console/crawl",
      "/search-console/submit",
      "/search-console/backlinks",
    ]) {
      expect(source).toContain(path);
    }
    expect(source).toContain("bingConnected.value");
    expect(source).toContain('heading: t("nav.searchConsole.bing")');
    expect(sidebar).toContain("item.heading");
  });

  it("links Maßnahmen after Übersicht and feeds its badge from the count route", () => {
    expect(source.indexOf("nav.dashboard.performance")).toBeLessThan(
      source.indexOf("nav.dashboard.recommendations"),
    );
    expect(source.indexOf("nav.dashboard.recommendations")).toBeLessThan(
      source.indexOf('key: "searchConsole"'),
    );
    expect(source).toContain('badge: "recommendations"');
    expect(sidebar).toContain("useRecommendationCount(projectId)");
    // Folded group keeps the count visible.
    expect(sidebar).toContain("groupBadge(entry)");
    expect(read("../../composables/useRecommendationCount.ts")).toContain(
      "/recommendations/count",
    );
  });

  it("shows the measures count on its own item, hidden at zero, not on the folded group", () => {
    expect(source).toContain('badge: "measures"');
    expect(sidebar).toContain("useMeasureCount(projectId)");
    expect(sidebar).toContain(
      '(badge === "recommendations" || badge === "measures") && count === 0',
    );
    expect(sidebar).toContain('item.badge !== "measures"');
    expect(read("../../composables/useMeasureCount.ts")).toContain(
      "/measures/count",
    );
  });

  it("links onpage items under the onpage folder", () => {
    for (const path of [
      "/onpage/events",
      "/onpage/pages",
      "/onpage/pages/groups",
      "/onpage/sitemaps",
      "/onpage/audit",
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
    ]) {
      expect(source).toContain(path);
    }
    expect(source).not.toContain("/serp-tracking/settings");
    expect(source).not.toContain("/settings/serp-tracking");
  });

  it("keeps every settings sub-page reachable from the project settings", () => {
    expect(source).toContain("nav.bottom.projectSettings");
    const settings = read("../../pages/project/[project]/settings.vue");
    for (const page of [
      "search-console",
      "serp-tracking",
      "analytics",
      "indexnow",
      "brand",
      "costs",
      "project",
    ]) {
      expect(settings).toContain("${base}/" + page);
    }
  });

  it("folds a group with a button that never navigates", () => {
    const nav = sidebar.slice(sidebar.indexOf("<nav"));
    const button = nav.slice(nav.indexOf("<button"), nav.indexOf("</button>"));

    expect(button).toContain('type="button"');
    expect(button).toContain(':aria-expanded="isOpen(entry.key)"');
    expect(button).toContain('@click="toggleGroup(entry.key)"');
    expect(button).not.toContain(":to=");
  });

  it("drops manual folding on navigation", () => {
    expect(sidebar).toMatch(
      /watch\(\s*\(\) => route\.path,\s*\(\) => \{\s*manualGroups\.value = \{\};/,
    );
  });

  it("keeps the property switcher at the top, above the nav", () => {
    const template = sidebar.slice(sidebar.indexOf("<template>"));

    expect(template.indexOf("<DropdownMenu")).toBeGreaterThan(-1);
    expect(template.indexOf("<DropdownMenu")).toBeLessThan(
      template.indexOf("<nav"),
    );
    expect(template).toContain('side="bottom"');
    expect(template).toContain("nav.sidebar.propertyCount");
    expect(template).toContain("localePath('/dashboard')");
    /* The admin link stays at the bottom. */
    expect(template.indexOf('v-if="adminNav"')).toBeGreaterThan(
      template.indexOf("</nav>"),
    );
  });
});
