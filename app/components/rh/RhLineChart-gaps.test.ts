import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as gapReasons from "../../utils/gap-reasons";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

// RANKH-160: RhLineChart links measured days across a gap and says why, but
// only where a chart asks for it.

const missed: SerpGapReason = {
  kind: "missed",
  count: 1,
  checkedDepth: null,
  measuredOn: null,
  of: "own",
};
const shortList: SerpGapReason = {
  kind: "shortList",
  count: 2,
  checkedDepth: 30,
  measuredOn: null,
  of: "own",
};

const POINTS = [
  { date: "2026-12-14", value: null },
  { date: "2026-12-15", value: 10 },
  { date: "2026-12-16", value: null },
  { date: "2026-12-17", value: null },
  { date: "2026-12-18", value: 14 },
  { date: "2026-12-19", value: 12 },
  { date: "2026-12-20", value: null },
];
const GAPS = [
  { date: "2026-12-14", reasons: [missed] },
  { date: "2026-12-16", reasons: [shortList] },
  { date: "2026-12-17", reasons: [shortList, missed] },
  { date: "2026-12-20", reasons: [missed] },
];

const line = (extra: object = {}) => ({
  key: "own",
  name: "own.de",
  color: "blue" as const,
  points: POINTS,
  ...extra,
});

async function render(props: Record<string, unknown>) {
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useId: () => "gap-note",
  };
  const modules = {
    "@vueuse/core": { useElementSize: () => ({ width: vue.ref(900) }) },
    "~/utils/rh-chart": chart,
    "~/utils/gap-reasons": gapReasons,
    "~~/shared/utils/locale-tag": localeTag,
  };
  const [component, strips] = await Promise.all([
    loadSfc("app/components/rh/RhLineChart.vue", {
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
  const app = vue.createSSRApp(component, {
    startDate: "2026-12-14",
    endDate: "2026-12-20",
    summary: "Sichtbarkeit",
    axis: "percent",
    unit: " %",
    ...props,
  });
  app.component("RhNoteMarks", { render: () => null });
  app.component("RhGapStrips", strips);
  return renderToString(app);
}

const yLabels = (html: string) =>
  [...html.matchAll(/text-anchor="end"[^>]*>\s*([^<]+?)\s*</g)].map(
    (match) => match[1],
  );

describe("RhLineChart without bridgeGaps", () => {
  it("draws as before, reasons given or not", async () => {
    const plain = await render({ series: [line()] });
    const withReasons = await render({
      series: [line({ own: true, gaps: GAPS })],
    });

    expect(withReasons).toBe(plain);
    expect(plain).not.toContain("data-bridge");
    expect(plain).not.toContain("<button");
    expect(plain.match(/<polyline/g)).toHaveLength(1);
  });
});

describe("RhLineChart with bridgeGaps", () => {
  it("links only the two measured days around the gap", async () => {
    const html = await render({
      series: [line({ own: true, gaps: GAPS })],
      bridgeGaps: true,
    });

    /* 15th to 18th; nothing before the 15th or after the 19th. */
    expect(html.match(/data-bridge/g)).toHaveLength(1);
    expect(html).toContain('stroke-dasharray="2 3"');
  });

  it("scales and labels the line by its measured values only", async () => {
    const bridged = await render({
      series: [line({ own: true, gaps: GAPS })],
      bridgeGaps: true,
    });
    const plain = await render({ series: [line()] });

    expect(yLabels(bridged)).toEqual(yLabels(plain));
    /* The end label is the last measured day, not a value for the 20th. */
    expect(bridged).toMatch(/12 %/);
    expect(bridged.match(/<title>own\.de, [^<]*<\/title>/g)).toHaveLength(3);
  });

  it("makes every day without a value a strip that says why", async () => {
    const html = await render({
      series: [line({ own: true, gaps: GAPS })],
      bridgeGaps: true,
    });
    const labels = [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(
      (match) => match[1],
    );

    expect(labels).toEqual([
      "14. Dez.: kein Wert. 1 Keyword unbekannt: Messung ausgeblieben",
      "16. Dez.: kein Wert. 2 Keywords unbekannt: Liste nur bis Platz 30 geprüft",
      "17. Dez.: kein Wert. 2 Keywords unbekannt: Liste nur bis Platz 30 geprüft; 1 Keyword unbekannt: Messung ausgeblieben",
      "20. Dez.: kein Wert. 1 Keyword unbekannt: Messung ausgeblieben",
    ]);
  });
});
