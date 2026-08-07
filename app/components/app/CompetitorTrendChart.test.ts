import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorTrendChart.vue"),
  "utf8",
);

describe("CompetitorTrendChart", () => {
  it("draws one line per series", () => {
    expect(source).toContain('v-for="line in lines"');
    expect(source).toContain("<polyline");
  });

  it("gives the project's own line the only colour on the chart", () => {
    expect(source).toContain("stroke-[var(--primary)]");
    expect(source).toContain("line.own");
  });

  it("greys competitors by rank instead of assigning each a hue", () => {
    expect(source).toContain("competitorStroke");
  });

  it("inverts the axis for average position, where 1 is the best value", () => {
    expect(source).toMatch(/metric === ['"]avgPosition['"]/);
    expect(source).toContain("inverted");
  });

  it("labels each line at its end rather than in a separate legend", () => {
    expect(source).toContain("labelX");
    expect(source).not.toContain('<ul class="legend"');
  });

  it("spreads overlapping endpoint labels apart using the tested layout helper", () => {
    // The bounded-drift algorithm itself is covered by real assertions in
    // shared/utils/__tests__/chart-label-layout.test.ts — a source-text
    // check here can't catch a broken algorithm, only that it's wired in.
    expect(source).toContain(
      'import { layoutChartLabels } from "~~/shared/utils/chart-label-layout"',
    );
    expect(source).toContain("layoutChartLabels(");
  });

  it("never labels a line with no drawable points", () => {
    expect(source).toContain(".filter((line) => line.hasPoints)");
  });

  it("marks every line's latest point, so a single measurement is still visible", () => {
    // A polyline needs two points to render at all — a domain with exactly
    // one day of history draws no line, only a floating label, unless its
    // current value is marked explicitly.
    expect(source).toContain("<circle");
    expect(source).toContain('v-for="point in endpoints"');
  });

  it("renders an explanatory state instead of an empty axis when nothing was measured", () => {
    expect(source).toContain("serp.competitors.chart.noMeasurements");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
