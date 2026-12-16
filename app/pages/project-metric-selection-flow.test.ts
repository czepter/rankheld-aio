import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* On the detail pages a KPI tile opens its chart inside the strip's card,
   through the shared selection model; the chart keeps its own switch only for
   metrics no tile reaches. */
const chartPagePaths = [
  "project/[project]/onpage/pages/[slug].vue",
  "project/[project]/onpage/pages/groups/[groupId].vue",
  "project/[project]/search-console/groups/[groupId].vue",
  "project/[project]/daily-performance/[date].vue",
].map((path) => resolve(import.meta.dirname, path));

describe("project metric selection flow", () => {
  it("lets the KPI tiles and the chart share one metric", () => {
    for (const path of chartPagePaths) {
      const source = readFileSync(path, "utf8");

      expect(source, path).toContain("<AppDetailChartCard");
      expect(source, path).toContain('v-model:metric="chartMetric"');
      expect(source, path).toContain(
        '<RhDetailKpiStrip v-model:selected="chartMetric"',
      );
      expect(source, path).toContain(':metric-switch="metricSwitch"');
      /* The chart belongs to the strip, so it grows out of the tiles. */
      expect(source, path).toMatch(
        /<RhDetailKpiStrip[^>]*>\s*<AppDetailChartCard[\s\S]*?\/>\s*<\/RhDetailKpiStrip>/,
      );
      expect(source, path).not.toContain("<AppMetricCard");
    }
  });
});
