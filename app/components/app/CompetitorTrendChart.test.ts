import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorTrendChart.vue"),
  "utf8",
);

describe("CompetitorTrendChart", () => {
  it("draws one line per series", () => {
    expect(source).toContain('v-for="line in drawOrder"');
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
    expect(source).toContain("axisTicks");
  });

  it("prints a date axis, so a bend can be placed in time", () => {
    expect(source).toContain("dateTicks");
    expect(source).toContain("formatAxisDay");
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

  it("draws in measured pixels, so the type keeps the size of the other charts", () => {
    // A fixed viewBox stretched to a wide card blew 10.5px labels up to 16px.
    expect(source).toContain("useElementSize");
    expect(source).toContain('class="block overflow-visible text-[12px]"');
    expect(source).not.toContain("VIEWBOX");
  });

  it("breaks a line at a day without a value instead of bridging it", () => {
    expect(source).toContain("lineSegments(");
  });

  it("renders an explanatory state instead of an empty axis when nothing was measured", () => {
    expect(source).toContain("serp.competitors.chart.noMeasurements");
  });

  it("calls measured days that are all gaps unknown, not unmeasured", () => {
    // RANKH-144: a one-day period whose own position is unknown has points,
    // all of them gaps; the ranking beside it says "unknown" too.
    expect(source).toContain("onlyGaps");
    expect(source).toContain("serp.keywordsPage.rank.unknown");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});

const day = (offset: number) =>
  new Date(Date.UTC(2026, 8, 7 + offset)).toISOString().slice(0, 10);

/** The chart as it draws once its frame has been measured at `width`. */
async function renderAt(width: number, metric = "visibility") {
  const component = await loadSfc(
    "app/components/app/CompetitorTrendChart.vue",
    {
      modules: {
        "@vueuse/core": { useElementSize: () => ({ width: vue.ref(width) }) },
        "~/utils/prototype-format": { formatTrendChange: String },
        "~/utils/rh-chart": chart,
      },
      globals: { ref: vue.ref, computed: vue.computed },
      render: true,
    },
  );
  const points = (values: Array<number | null>) =>
    values.map((value, index) => ({
      date: day(index),
      visibility: value ?? 0,
      avgPosition: value,
      coverage: value ?? 0,
    }));
  const app = vue.createSSRApp(component, {
    metric,
    series: [
      { domain: "own.example", own: true, points: points([3, 4, null, 5.5]) },
      { domain: "rival.example", own: false, points: points([12, 9, 26, 4]) },
    ],
  });
  app.config.globalProperties.$t = (key: string) => key;
  return renderToString(app);
}

describe("CompetitorTrendChart as drawn", () => {
  it("spans the measured width instead of stretching a fixed box", async () => {
    const html = await renderAt(1100);
    expect(html).toContain('viewBox="0 0 1100 320"');
    expect(html).toContain("text-[12px]");
  });

  it("prints German numbers and the axis dates of the other charts", async () => {
    const html = await renderAt(1100);
    expect(html).toContain("5,5 %");
    expect(html).not.toMatch(/\d\.\d %/);
    expect(html).toContain("7. Sept.");
  });

  it("leaves a gap where a position is unknown", async () => {
    const html = await renderAt(1100, "avgPosition");
    const ownRuns = /data-own="true"[\s\S]*?<\/g>/.exec(html)?.[0] ?? "";
    // [3, 4] before the gap is a line, the lone 5.5 after it a dot.
    expect(ownRuns.match(/<polyline/g)).toHaveLength(1);
    expect(ownRuns.match(/<circle/g)).toHaveLength(1);
  });
});
