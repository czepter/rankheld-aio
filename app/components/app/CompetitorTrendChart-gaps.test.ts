import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import * as competitorSeries from "../../utils/competitor-series";
import * as gapReasons from "../../utils/gap-reasons";
import * as prototypeFormat from "../../utils/prototype-format";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, settle, type TestNode } from "../../test/mount";

// RANKH-160, RANKH-166, RANKH-167, RANKH-168:
// - WCAG 1.4.11 >= 3:1 contrast for all 5 competitor lines (light & dark)
// - Greyscale distinguishability across all 5 competitors, own domain & bridge
//   in both the chart and the legend (1440 px & 390 px)
// - WCAG 2.5.8 >= 24x24 px non-overlapping gap hit targets & non-overlapping
//   inline gap notice below the chart SVG.

const tailwindCss = readFileSync(
  resolve(process.cwd(), "app/assets/css/tailwind.css"),
  "utf8",
);
const chartSource = readFileSync(
  resolve(process.cwd(), "app/components/app/CompetitorTrendChart.vue"),
  "utf8",
);
const rankingTableSource = readFileSync(
  resolve(process.cwd(), "app/components/app/CompetitorRankingTable.vue"),
  "utf8",
);

/** Parses `--token: #rrggbb;` pairs inside a CSS block (":root" or ".dark"). */
function parseThemeTokens(css: string, selector: ":root" | ".dark") {
  const escaped = selector.replace(".", "\\.");
  const match = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(css);
  if (!match) throw new Error(`Missing CSS block for ${selector}`);
  const tokens = new Map<string, string>();
  for (const [, name, hex] of match[1]!.matchAll(
    /(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g,
  )) {
    tokens.set(name!, hex!.toLowerCase());
  }
  return tokens;
}

/** WCAG 2.x relative luminance for an sRGB #rrggbb colour. */
function relativeLuminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/../g)!
    .map((part) => {
      const srgb = Number.parseInt(part, 16) / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const reason = (
  kind: SerpGapReason["kind"],
  of: SerpGapReason["of"],
  checkedDepth: number | null = null,
): SerpGapReason => ({ kind, count: 1, checkedDepth, measuredOn: null, of });

function buildSixDomainSeries(
  startDate: string,
  endDate: string,
  gapIndexes: number[],
) {
  const days = chart.listDays(startDate, endDate);
  const gapSet = new Set(gapIndexes);
  const domains = [
    { domain: "own.example", own: true, base: 14 },
    { domain: "rival-1.example", own: false, base: 24 },
    { domain: "rival-2.example", own: false, base: 19 },
    { domain: "rival-3.example", own: false, base: 15 },
    { domain: "rival-4.example", own: false, base: 11 },
    { domain: "rival-5.example", own: false, base: 7 },
  ];

  return domains.map(({ domain, own, base }) => ({
    domain,
    own,
    points: days.map((date, index) => ({
      date,
      visibility: gapSet.has(index) ? null : base + (index % 3),
      avgPosition: gapSet.has(index) ? null : 5 + (index % 4),
      coverage: gapSet.has(index) ? null : 40 + base,
    })),
    gaps: gapIndexes.map((index) => ({
      date: days[index]!,
      reasons: [
        own ? reason("shortList", "own", 30) : reason("missed", "competitor"),
      ],
    })),
  }));
}

async function loadCompetitorChart(chartWidth = 960) {
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useId: () => "comp-gap-note",
    $t: germanT,
  };
  const modules = {
    "@vueuse/core": { useElementSize: () => ({ width: vue.ref(chartWidth) }) },
    "~/utils/competitor-series": competitorSeries,
    "~/utils/prototype-format": prototypeFormat,
    "~/utils/rh-chart": chart,
    "~/utils/gap-reasons": gapReasons,
  };
  const [component, strips] = await Promise.all([
    loadSfc("app/components/app/CompetitorTrendChart.vue", {
      modules,
      globals,
      render: true,
    }),
    loadSfc("app/components/rh/RhGapStrips.vue", {
      modules,
      globals,
      render: true,
    }),
  ]);
  return { component, strips };
}

async function renderChart(
  series: ReturnType<typeof buildSixDomainSeries>,
  chartWidth = 960,
) {
  const { component, strips } = await loadCompetitorChart(chartWidth);
  const app = vue.createSSRApp(component, {
    series,
    metric: "visibility",
  });
  app.config.globalProperties.$t = germanT as never;
  app.component("RhGapStrips", strips);
  return renderToString(app);
}

describe("CompetitorTrendChart contrast & greyscale encoding (RANKH-167)", () => {
  it("meets WCAG 1.4.11 (>= 3.0:1) for own and all 5 competitor lines in light & dark mode", () => {
    const light = parseThemeTokens(tailwindCss, ":root");
    const dark = parseThemeTokens(tailwindCss, ".dark");

    const allSeries = [
      competitorSeries.OWN_SERIES_STYLE,
      ...competitorSeries.COMPETITOR_SERIES_STYLES,
    ];
    expect(competitorSeries.COMPETITOR_SERIES_STYLES).toHaveLength(5);

    for (const [themeName, tokens] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const backgrounds = ["--card", "--surface", "--card-2"].map((name) => ({
        name,
        hex: tokens.get(name)!,
      }));

      for (const series of allSeries) {
        const strokeHex = tokens.get(series.token);
        expect(strokeHex, `${themeName} ${series.token}`).toBeDefined();

        for (const bg of backgrounds) {
          const ratio = contrastRatio(strokeHex!, bg.hex);
          expect(
            ratio,
            `${themeName} ${series.token} (${strokeHex}) vs ${bg.name} (${bg.hex})`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it("does not alter --chart-guide or --grey-series and does not use them for competitor lines", () => {
    const light = parseThemeTokens(tailwindCss, ":root");
    const dark = parseThemeTokens(tailwindCss, ".dark");

    /* Existing gridline/guide/grey tokens stay untouched. */
    expect(light.get("--chart-guide")).toBe("#a3a39d");
    expect(light.get("--grey-series")).toBe("#a9a9a3");
    expect(dark.get("--chart-guide")).toBe("#6b6b66");
    expect(dark.get("--grey-series")).toBe("#5a5a5a");

    /* Neither CompetitorTrendChart nor CompetitorRankingTable uses them. */
    expect(chartSource).not.toContain("--grey-series");
    expect(chartSource).not.toContain("--chart-guide");
    expect(rankingTableSource).not.toContain("--grey-series");
    expect(rankingTableSource).not.toContain("--chart-guide");
  });

  it("gives all 5 competitors unique dash patterns and unique marker shapes distinct from own and bridge", () => {
    const bridge = competitorSeries.COMPETITOR_BRIDGE;
    const numbers = (pattern: string) =>
      pattern.split(/\s+/).filter(Boolean).map(Number);
    const dashesOf = (pattern: string) =>
      numbers(pattern).filter((_, index) => index % 2 === 0);
    const spacesOf = (pattern: string) =>
      numbers(pattern).filter((_, index) => index % 2 === 1);

    const competitorDashes = competitorSeries.COMPETITOR_SERIES_STYLES.map(
      (style) => style.dash,
    );
    const allMarkers = [
      competitorSeries.OWN_SERIES_STYLE.marker,
      ...competitorSeries.COMPETITOR_SERIES_STYLES.map((style) => style.marker),
    ];

    /* Every competitor has its own unique dash pattern (at most one solid). */
    expect(new Set(competitorDashes).size).toBe(5);
    /* Every series (own + 5 competitors) has its own unique geometric marker. */
    expect(new Set(allMarkers).size).toBe(6);

    /* Every dashed competitor line is unmistakably distinct from the dotted bridge. */
    const bridgeMaxDash = Math.max(...dashesOf(bridge.dash));
    for (const pattern of competitorDashes.filter(Boolean)) {
      const longestDash = Math.max(...dashesOf(pattern));
      const longestSpace = Math.max(...spacesOf(pattern));
      expect(longestDash, pattern).toBeGreaterThanOrEqual(2 * bridgeMaxDash);
      expect(longestDash, pattern).toBeGreaterThan(longestSpace);
      expect(pattern).not.toBe(bridge.dash);
    }
  });

  it.each([
    ["desktop 1440 px", 960],
    ["mobile 390 px", 346],
  ] as const)(
    "mirrors all 5 competitor patterns and marker shapes in both chart and legend (%s)",
    async (_viewport, width) => {
      const series = buildSixDomainSeries("2026-12-01", "2026-12-14", [5, 6]);
      const html = await renderChart(series, width);

      /* All 6 marker shapes appear in the chart SVG and in the legend SVGs. */
      const chartMarkers = new Set(
        [...html.matchAll(/data-marker-shape="([^"]+)"/g)].map(
          (match) => match[1],
        ),
      );
      const legendMarkers = new Set(
        [...html.matchAll(/data-legend-marker="([^"]+)"/g)].map(
          (match) => match[1],
        ),
      );
      expect(chartMarkers).toEqual(
        new Set(["circle", "square", "diamond", "triangle", "ring", "cross"]),
      );
      expect(legendMarkers).toEqual(chartMarkers);

      /* All 4 non-solid competitor dash patterns and the bridge dash are rendered. */
      for (const style of competitorSeries.COMPETITOR_SERIES_STYLES) {
        expect(html).toContain(style.stroke);
        if (style.dash) {
          expect(html).toContain(`stroke-dasharray="${style.dash}"`);
        }
      }
      expect(html).toContain('stroke-dasharray="2 3"');
      /* Legend swatches are 36 px wide so dash-dot and dash-dot-dot stay legible. */
      expect(html.match(/width="36" height="12"/g)).toHaveLength(6);
    },
  );
});

describe("CompetitorTrendChart gap targets & inline notice (RANKH-166, RANKH-168)", () => {
  it("provides >= 24x24 px non-overlapping targets and an inline notice below the SVG at 390 px", async () => {
    const series = buildSixDomainSeries(
      "2026-11-23",
      "2026-12-20",
      [2, 10, 11, 25],
    );
    const { component, strips } = await loadCompetitorChart(346);
    const root = mount(
      component,
      () => ({ series, metric: "visibility" }),
      (app) => {
        app.config.globalProperties.$t = germanT as never;
        app.component("RhGapStrips", strips);
      },
    );
    await settle();

    const gapButtons = findAll(
      root,
      (node) =>
        node.tag === "button" && typeof node.props["data-gap-day"] === "string",
    );
    expect(gapButtons.length).toBeGreaterThan(0);

    const parsePx = (node: TestNode, prop: "left" | "width" | "height") =>
      Number.parseFloat(
        (node.props.style as Record<string, string>)?.[prop] ?? "0",
      );

    for (let index = 0; index < gapButtons.length; index += 1) {
      const width = parsePx(gapButtons[index]!, "width");
      const height = parsePx(gapButtons[index]!, "height");
      expect(width).toBeGreaterThanOrEqual(24);
      expect(height).toBeGreaterThanOrEqual(24);
      if (index > 0) {
        const prevLeft = parsePx(gapButtons[index - 1]!, "left");
        const prevWidth = parsePx(gapButtons[index - 1]!, "width");
        expect(parsePx(gapButtons[index]!, "left")).toBeGreaterThanOrEqual(
          prevLeft + prevWidth - 0.01,
        );
      }
    }

    /* Tapping a gap button opens the non-overlapping notice below the chart SVG. */
    (gapButtons[0]!.props.onClick as (event?: unknown) => void)({});
    await settle();

    const notice = findAll(root, (node) => "data-gap-notice" in node.props)[0]!;
    expect(notice).toBeDefined();
    expect(String(notice.props.class ?? "")).not.toContain("absolute");
    expect(notice.props.style).toBeUndefined();
    expect(notice.props["data-gap-active"]).toBe("2026-11-25");

    /* Visual highlight marks the tapped day on the chart while the notice is open. */
    expect(
      findAll(
        root,
        (node) => node.props["data-gap-active-mark"] === "2026-11-25",
      ),
    ).toHaveLength(1);
  });
});
