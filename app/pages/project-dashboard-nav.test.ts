import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sidebar = () => readFileSync("app/components/app/AppSidebar.vue", "utf8");

const bereichDashboards = [
  {
    label: "SEARCH CONSOLE",
    path: "/search-console",
    page: "app/pages/project/[project]/search-console/index.vue",
  },
  {
    label: "SERP TRACKING",
    path: "/serp-tracking",
    page: "app/pages/project/[project]/serp-tracking/index.vue",
  },
  {
    label: "ONPAGE",
    path: "/onpage",
    page: "app/pages/project/[project]/onpage/index.vue",
  },
];

describe("Bereich dashboards", () => {
  it.each(bereichDashboards)(
    "$label has an Übersicht entry pointing at $path",
    ({ path }) => {
      expect(sidebar()).toContain(
        "to: localePath(`${projectBase.value}" + path + "`)",
      );
    },
  );

  it.each(bereichDashboards)("$label has an Übersicht page", ({ page }) => {
    expect(existsSync(page)).toBe(true);
  });

  it("marks every Übersicht entry exact so child routes do not activate it", () => {
    // Each Übersicht path is a prefix of its siblings (/search-console is a
    // prefix of /search-console/queries), so without `exact` the entry would
    // stay lit on every page of its Bereich.
    const source = sidebar();

    for (const { path } of bereichDashboards) {
      const anchor = "to: localePath(`${projectBase.value}" + path + "`),\n";
      const index = source.indexOf(anchor);

      expect(index, `no nav entry for ${path}`).toBeGreaterThan(-1);
      expect(
        source.slice(index, index + anchor.length + 120),
        `${path} entry is missing exact: true`,
      ).toContain("exact: true");
    }
  });
});
