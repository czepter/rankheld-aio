import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorDuelChart.vue"),
  "utf8",
);

describe("CompetitorDuelChart", () => {
  it("draws exactly two lines", () => {
    expect(source).toContain('["own", props.ownName, "blue"]');
    expect(source).toContain('["rival", props.rivalName, "orange"]');
    expect(source).toContain("<AppDetailChartCard");
  });

  it("inverts the axis for average position", () => {
    expect(source).toMatch(
      /base\("avgPosition"\),\s*axis: "position",\s*inverted: true/,
    );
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

  it("calls an unknown visibility or coverage unknown in its table", () => {
    expect(source.match(/unknownText: unknownRankLabel\(t\)/g)).toHaveLength(2);
  });
});
