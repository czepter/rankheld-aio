import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pagePaths = [
  "project/[project]/index.vue",
  "project/[project]/search-console/queries.vue",
  "project/[project]/onpage/pages/index.vue",
  "project/[project]/onpage/pages/[slug].vue",
  "project/[project]/search-console/keywords/[query].vue",
  "project/[project]/search-console/groups/[groupId].vue",
  "project/[project]/onpage/pages/groups/[groupId].vue",
].map((path) => resolve(import.meta.dirname, path));

describe("project performance KPI borders", () => {
  it("uses parent grid gaps for KPI separators", () => {
    for (const path of pagePaths) {
      const source = readFileSync(path, "utf8");
      const metricCardIndex = source.indexOf("<AppMetricCard");
      // ' class="' (space-prefixed) so a `:class="..."` binding on an
      // intervening element (e.g. a clickable filter button wrapping the
      // card) isn't mistaken for the parent grid's own static class.
      const gridStartIndex = source.lastIndexOf(' class="', metricCardIndex);
      const gridClass = source
        .slice(gridStartIndex)
        .match(/class="([^"]+)"/s)?.[1];
      const gridClassTokens = gridClass?.split(/\s+/) ?? [];

      expect(gridClass, path).toBeDefined();
      expect(gridClassTokens, path).toContain("gap-px");
      expect(gridClassTokens, path).toContain("bg-border");
    }
  });

  it("does not target removed metric card borders for active status filters", () => {
    const source = readFileSync(
      resolve(import.meta.dirname, "project/[project]/onpage/pages/index.vue"),
      "utf8",
    );

    expect(source).not.toContain("[&>div]:border-primary");
    expect(source).toContain("[&>div]:bg-primary/10");
  });
});
