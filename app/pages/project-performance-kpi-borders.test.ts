import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The Overall board is absent on purpose: its numbers are a plain grid inside a
// card (RhKpiGrid), without separators.
const pagePaths = [
  "project/[project]/onpage/pages/[slug].vue",
  "project/[project]/search-console/keywords/[query].vue",
  "project/[project]/search-console/groups/[groupId].vue",
  "project/[project]/onpage/pages/groups/[groupId].vue",
].map((path) => resolve(import.meta.dirname, path));

describe("project performance KPI borders", () => {
  /* The three section overviews share one strip: every cell has a left
     hairline, and the list is pulled out of its clipping box so the first
     column of each row shows none. */
  it("separates the cells of the section strip with hairlines", () => {
    const strip = readFileSync(
      resolve(import.meta.dirname, "../components/rh/RhKpiStrip.vue"),
      "utf8",
    );

    expect(strip).toContain("[&>*]:border-l");
    expect(strip).toContain("[&>*]:border-line");
    expect(strip).toContain("overflow-hidden");
    expect(strip).toContain("-ml-[15px]");
    expect(strip).toContain("md:-ml-[23px]");
    expect(strip).toContain("grid-cols-2");
    expect(strip).toContain("md:grid-cols-3");
    expect(strip).toContain("xl:grid-cols-5");
    // No gap colour that would paint an empty cell in a half-filled row.
    expect(strip).not.toContain("bg-border");
    expect(strip).not.toContain("gap-px");
  });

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

  it("marks active status filters on the toggle itself", () => {
    const read = (path: string) =>
      readFileSync(resolve(import.meta.dirname, path), "utf8");
    const page = read("project/[project]/onpage/pages/index.vue");
    const strip = read("../components/rh/RhFilterStrip.vue");

    expect(page).toContain("<RhFilterStrip");
    expect(page).toContain("pressed: activeLifecycleFilter.value === key");
    expect(page).toContain("pressed: activeHttpStatusFilter.value === key");
    expect(page).not.toContain("[&>div]:border-primary");
    expect(strip).toContain("bg-raised");
    expect(strip).toContain(':aria-pressed="item.pressed"');
    // A `dl` may not hold buttons.
    expect(strip).not.toContain("<dl");
  });
});
