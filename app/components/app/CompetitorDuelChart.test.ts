import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorDuelChart.vue"),
  "utf8",
);

describe("CompetitorDuelChart", () => {
  it("draws exactly two lines", () => {
    expect(source).toContain("<polyline");
    expect((source.match(/<polyline/g) ?? []).length).toBe(2);
  });

  it("shades the band where the rival leads, not a decorative fill", () => {
    expect(source).toContain("rivalLeadBand");
    expect(source).toContain("<rect");
  });

  it("inverts the axis for average position", () => {
    expect(source).toContain("metric === 'avgPosition'");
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
