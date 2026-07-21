import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const chartPagePaths = [
  "project/[project]/index.vue",
  "project/[project]/search-console/pages/[slug].vue",
  "project/[project]/search-console/keywords/[query].vue",
  "project/[project]/search-console/groups/[groupId].vue",
  "project/[project]/search-console/pages/groups/[groupId].vue",
].map((path) => resolve(import.meta.dirname, path));

describe("project metric selection flow", () => {
  it("makes KPI cards selectable on pages with trend charts", () => {
    for (const path of chartPagePaths) {
      const source = readFileSync(path, "utf8");
      const chartIndex = source.indexOf("<AppPrototypeTrendChart");
      const precedingSource = source.slice(0, chartIndex);

      expect(chartIndex, path).toBeGreaterThan(-1);
      expect(source, path).toContain(":selected-metrics=");
      expect(precedingSource, path).toContain("<AppMetricCard");
      expect(precedingSource, path).toContain("selectable");
      expect(precedingSource, path).toContain(":selected=");
      expect(precedingSource, path).toContain("@toggle=");
    }
  });
});
