import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The detail pages left this flow: their chart has a metric switch of its own
   and the KPI numbers are not toggles. What is left to guard is that each of
   them draws its chart through the shared card. */
const chartPagePaths = [
  "project/[project]/onpage/pages/[slug].vue",
  "project/[project]/onpage/pages/groups/[groupId].vue",
  "project/[project]/search-console/groups/[groupId].vue",
].map((path) => resolve(import.meta.dirname, path));

describe("project metric selection flow", () => {
  it("switches the chart's metric on the chart card, not on KPI cards", () => {
    for (const path of chartPagePaths) {
      const source = readFileSync(path, "utf8");

      expect(source, path).toContain("<AppDetailChartCard");
      expect(source, path).toContain('v-model:metric="chartMetric"');
      expect(source, path).not.toContain("<AppMetricCard");
    }
  });
});
