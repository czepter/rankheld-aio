import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The Overall board is absent here on purpose: its KPI tiles now sit inside
// AppMetricBand, so the hairline grid lives in that component. The invariant is
// unchanged and is asserted against the component below.
const pagePaths = [
  "project/[project]/search-console/index.vue",
  "project/[project]/serp-tracking/index.vue",
  "project/[project]/onpage/index.vue",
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

  it("keeps the hairline grid in MetricBand, which now hosts the Overall board's tiles", () => {
    const band = readFileSync(
      resolve(import.meta.dirname, "../components/app/MetricBand.vue"),
      "utf8",
    );
    const overview = readFileSync(
      resolve(import.meta.dirname, "project/[project]/index.vue"),
      "utf8",
    );

    // Separators are the parent grid's 1px gaps over a border-coloured
    // background — never a border on each card.
    expect(band).toContain('class="grid gap-px bg-border"');
    expect(overview).toContain("<AppMetricBand");
    expect(overview).not.toContain(
      'border-b border-border"\n          selectable',
    );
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
