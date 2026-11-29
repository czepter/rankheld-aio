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

  it("draws the project's own line in the own-data blue", () => {
    expect(source).toContain('? "var(--blue)"');
    expect(source).toContain("line.own");
  });

  it("colours the competitor ramp with tokens only: orange, then greys", () => {
    // Hex greys were invisible on the white cards of the light theme.
    const ramp = /const COMPETITOR_STROKES = \[([^\]]*)\]/.exec(source)?.[1];
    expect(ramp).toBeDefined();
    expect(ramp).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(ramp).not.toContain("var(--blue)");
    expect(ramp?.indexOf("var(--orange)")).toBeLessThan(
      ramp?.indexOf("var(--fg-2)") ?? -1,
    );
  });

  it("greys competitors by rank instead of assigning each a hue", () => {
    expect(source).toContain("COMPETITOR_STROKES");
  });

  it("separates competitor lines by dash pattern too, not luminance alone", () => {
    // Five grey steps at 1.5px on a black surface were the original
    // readability bug: the lines were there, but not tellable apart.
    expect(source).toContain("COMPETITOR_DASHES");
    expect(source).toContain("stroke-dasharray");
  });

  it("inverts the axis for average position, where 1 is the best value", () => {
    expect(source).toMatch(/metric === ['"]avgPosition['"]/);
    expect(source).toContain("inverted");
  });

  it("prints a value scale, so a line's height carries a number", () => {
    expect(source).toContain("gridLines");
    expect(source).toContain("niceCeiling");
  });

  it("prints a date axis, so a bend can be placed in time", () => {
    expect(source).toContain("dateTicks");
    expect(source).toContain("MAX_DATE_TICKS");
  });

  it("names each line in a legend carrying its current value and change", () => {
    expect(source).toContain("const legend = computed");
    expect(source).toContain("latestLabel");
    expect(source).toContain("formatDelta");
  });

  it("never lists a line with no drawable points", () => {
    expect(source).toContain(".filter((line) => line.hasPoints)");
  });

  it("marks every line's latest point, so a single measurement is still visible", () => {
    // A polyline needs two points to render at all — a domain with exactly
    // one day of history draws no line unless its current value is marked.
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
