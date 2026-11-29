import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");

function read(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("project daily performance drilldown UI", () => {
  it("lets the overview chart select a daily point and navigates to drilldown page", () => {
    const bars = read("app/components/rh/RhBarChart.vue");
    const card = read("app/components/app/OverviewClicksCard.vue");
    const overview = read("app/pages/project/[project]/index.vue");

    expect(bars).toContain("@click=\"emit('select', bar.date)\"");
    expect(bars).toContain("@keydown.enter=\"emit('select', bar.date)\"");
    expect(card).toContain("@select=\"emit('select-day', $event)\"");
    expect(overview).toContain('@select-day="openDay"');
    expect(overview).toContain("/daily-performance/");
    expect(overview).toContain('query.set("drilldownDate", date);');
    expect(overview).not.toContain("AppDailyPerformanceDrilldown");
  });

  it("renders the accepted daily details columns without an extra driver-open action", () => {
    const panel = read("app/components/app/DailyPerformanceDrilldown.vue");

    expect(panel).toContain("Klicks Δ 7T");
    expect(panel).toContain("Impr. Δ 7T");
    expect(panel).toContain("Als Notiz merken");
    expect(panel).not.toContain("Treiber öffnen");
    expect(panel).not.toContain("Anteil am Tag");
  });
});
