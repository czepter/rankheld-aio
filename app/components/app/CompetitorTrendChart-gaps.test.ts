import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import * as gapReasons from "../../utils/gap-reasons";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

// RANKH-160: the competitor chart links measured days across a gap in a
// pattern of its own and says why a day is blank, for whom.

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorTrendChart.vue"),
  "utf8",
);

const reason = (
  kind: SerpGapReason["kind"],
  of: SerpGapReason["of"],
  checkedDepth: number | null = null,
): SerpGapReason => ({ kind, count: 1, checkedDepth, measuredOn: null, of });

const day = (index: number) => `2026-12-${String(14 + index).padStart(2, "0")}`;
const points = (values: Array<number | null>) =>
  values.map((value, index) => ({
    date: day(index),
    visibility: value,
    avgPosition: value,
    coverage: value,
  }));

const SERIES = [
  {
    domain: "own.example",
    own: true,
    points: points([null, 3, null, 5, null]),
    gaps: [
      { date: day(0), reasons: [reason("missed", "own")] },
      { date: day(2), reasons: [reason("shortList", "own", 30)] },
      { date: day(4), reasons: [reason("failed", "own")] },
    ],
  },
  {
    domain: "rival.example",
    own: false,
    points: points([null, 12, null, null, null]),
    gaps: [
      { date: day(0), reasons: [reason("missed", "own")] },
      { date: day(2), reasons: [reason("shortList", "own", 30)] },
      { date: day(3), reasons: [reason("empty", "competitor")] },
      { date: day(4), reasons: [reason("failed", "own")] },
    ],
  },
];

async function render(series: unknown = SERIES) {
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useId: () => "gap-note",
  };
  const modules = {
    "@vueuse/core": { useElementSize: () => ({ width: vue.ref(1000) }) },
    "~/utils/prototype-format": { formatTrendChange: String },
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
  const app = vue.createSSRApp(component, { metric: "visibility", series });
  app.config.globalProperties.$t = (key: string) => key;
  app.component("RhGapStrips", strips);
  return renderToString(app);
}

describe("CompetitorTrendChart across a gap", () => {
  it("links the own measured days in a thinner pattern no line has", async () => {
    const html = await render();
    const dashes = /const COMPETITOR_DASHES = \[([^\]]*)\]/
      .exec(source)![1]!
      .split(",")
      .map((entry) => entry.trim().replaceAll('"', ""));

    /* The own 3 and 5; the competitor has one measured day only. */
    expect(html.match(/data-bridge/g)).toHaveLength(1);
    expect(dashes).not.toContain("2 3");
    expect(html).toContain('stroke-dasharray="2 3"');
    expect(html).toMatch(/data-bridge[^>]*>\s*<line[^>]*stroke-width="1"/);
    /* A dot at each end of the link. */
    expect(
      /data-bridge[\s\S]*?<\/g>/.exec(html)![0].match(/<circle/g),
    ).toHaveLength(2);
  });

  it("gives no competitor a short dotted pattern that reads as a bridge", () => {
    /* "1 3" for the fourth competitor looked like the bridge's "2 3" in
       greyscale: measured days passed for a gap. Every dashed line needs a
       dash clearly longer than the bridge's and than its own spaces. */
    const numbers = (pattern: string) =>
      pattern.split(/\s+/).filter(Boolean).map(Number);
    const dashesOf = (pattern: string) =>
      numbers(pattern).filter((_, index) => index % 2 === 0);
    const spacesOf = (pattern: string) =>
      numbers(pattern).filter((_, index) => index % 2 === 1);
    const bridge = /const BRIDGE = \{[^}]*dash: "([^"]+)"/.exec(source)![1]!;
    const patterns = /const COMPETITOR_DASHES = \[([^\]]*)\]/
      .exec(source)![1]!
      .split(",")
      .map((entry) => entry.trim().replaceAll('"', ""))
      .filter(Boolean);

    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) {
      const longest = Math.max(...dashesOf(pattern));
      expect(longest, pattern).toBeGreaterThanOrEqual(
        2 * Math.max(...dashesOf(bridge)),
      );
      expect(longest, pattern).toBeGreaterThan(Math.max(...spacesOf(pattern)));
    }
  });

  it("takes value, change and scale from the measured days only", async () => {
    const html = await render();
    const ownRow = html
      .split(/<li[ >]/)
      .find(
        (row) => row.includes(">own.example") || row.includes("own.example<"),
      )!
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");

    /* Latest 5 %, change 5 - 3 = 2: the blank last day counts for nothing. */
    expect(ownRow).toContain("5 %");
    expect(ownRow).toContain(" 2 ");
    const ticks = [...html.matchAll(/text-anchor="end"[^>]*>\s*([^<]+?)\s*</g)]
      .map((match) => match[1]!)
      .map((label) => Number(label.replace(" %", "").replace(",", ".")));
    expect(Math.min(...ticks)).toBe(0);
    expect(Math.max(...ticks)).toBeLessThan(20);
  });

  it("says on each blank day why, for the own domain and the competitor", async () => {
    const html = await render();
    const labels = [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(
      (match) => match[1],
    );

    expect(labels).toEqual([
      "14. Dez.: kein Wert. own.example: 1 Keyword unbekannt: Messung ausgeblieben",
      "16. Dez.: kein Wert. own.example: 1 Keyword unbekannt: Liste nur bis Platz 30 geprüft",
      "17. Dez.: kein Wert. rival.example: 1 Keyword unbekannt: leere Antwort",
      "18. Dez.: kein Wert. own.example: 1 Keyword unbekannt: Messung fehlgeschlagen",
    ]);
  });
});
