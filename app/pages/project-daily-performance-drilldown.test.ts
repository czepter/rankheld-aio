import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");

function read(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("project daily performance drilldown UI", () => {
  it("lets the overview chart select a daily point and navigates to drilldown page", () => {
    const chart = read("app/components/app/PrototypeTrendChart.vue");
    const overview = read("app/pages/project/[project]/index.vue");

    expect(chart).toContain('"select-point": [point: PerformanceTrendPoint]');
    expect(chart).toContain('emit("select-point"');
    expect(overview).toContain('@select-point="openDailyPerformanceDetails"');
    expect(overview).toContain("/daily-performance/");
    expect(overview).not.toContain("AppDailyPerformanceDrilldown");
  });

  it("renders the accepted daily details columns without an extra driver-open action", () => {
    const panel = read("app/components/app/DailyPerformanceDrilldown.vue");

    expect(panel).toContain("Klicks Δ 7T");
    expect(panel).toContain("Impr. Δ 7T");
    expect(panel).toContain("Als Annotation merken");
    expect(panel).not.toContain("Treiber öffnen");
    expect(panel).not.toContain("Anteil am Tag");
  });
});
