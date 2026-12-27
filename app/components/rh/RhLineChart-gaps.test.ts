import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as gapReasons from "../../utils/gap-reasons";
import * as chart from "../../utils/rh-chart";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import {
  findAll,
  mount,
  settle,
  textOf,
  type TestNode,
} from "../../test/mount";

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

async function loadChart(chartWidth = 900) {
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useId: () => "gap-note",
  };
  const modules = {
    "@vueuse/core": { useElementSize: () => ({ width: vue.ref(chartWidth) }) },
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
  return { component, strips };
}

async function render(props: Record<string, unknown>, chartWidth = 900) {
  const { component, strips } = await loadChart(chartWidth);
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

async function mountChart(props: Record<string, unknown>, chartWidth = 346) {
  const { component, strips } = await loadChart(chartWidth);
  const root = mount(
    component,
    () => ({
      startDate: "2026-12-14",
      endDate: "2026-12-20",
      summary: "Sichtbarkeit",
      axis: "percent",
      unit: " %",
      ...props,
    }),
    (app) => {
      app.component("RhNoteMarks", { render: () => null });
      app.component("RhGapStrips", strips);
    },
  );
  await settle();
  return root;
}

const px = (style: unknown, prop: "left" | "width" | "height") => {
  const raw = (style as Record<string, string> | undefined)?.[prop] ?? "0";
  return Number.parseFloat(raw);
};

const classOf = (node: TestNode) => String(node.props.class ?? "");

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

  it("gives every empty-day button >= 24x24 px without overlap on a 390 px 28-day chart (RANKH-166)", async () => {
    const days = chart.listDays("2026-11-23", "2026-12-20");
    const gapIndices = new Set([0, 8, 12, 13, 27]);
    const points = days.map((date, index) => ({
      date,
      value: gapIndices.has(index) ? null : 10 + (index % 4),
    }));
    const gaps = [...gapIndices].map((index) => ({
      date: days[index]!,
      reasons: [index === 13 ? shortList : missed],
    }));

    const root = await mountChart(
      {
        startDate: "2026-11-23",
        endDate: "2026-12-20",
        series: [line({ own: true, points, gaps })],
        bridgeGaps: true,
      },
      346,
    );

    const buttons = findAll(
      root,
      (node) =>
        node.tag === "button" && typeof node.props["data-gap-day"] === "string",
    );
    expect(buttons.length).toBeGreaterThan(0);

    const boxes = buttons.map((button) => ({
      left: px(button.props.style, "left"),
      width: px(button.props.style, "width"),
      height: px(button.props.style, "height"),
    }));
    for (let index = 0; index < boxes.length; index += 1) {
      expect(boxes[index]!.width).toBeGreaterThanOrEqual(24);
      expect(boxes[index]!.height).toBeGreaterThanOrEqual(24);
      if (index > 0) {
        const previous = boxes[index - 1]!;
        expect(boxes[index]!.left).toBeGreaterThanOrEqual(
          previous.left + previous.width - 0.01,
        );
      }
    }

    /* Tapping the merged cluster (days 12 & 13) opens day 12 and lets Prev/Next reach day 13. */
    const cluster = buttons.find((button) =>
      String(button.props["data-gap-day"]).includes(","),
    )!;
    expect(cluster).toBeDefined();
    (cluster.props.onClick as (event?: unknown) => void)({});
    await settle();

    let notice = findAll(root, (node) => "data-gap-notice" in node.props)[0];
    expect(notice?.props["data-gap-active"]).toBe(days[12]);

    const nextBtn = findAll(root, (node) => "data-gap-next" in node.props)[0]!;
    expect(classOf(nextBtn)).toContain("size-7");
    (nextBtn.props.onClick as () => void)();
    await settle();

    notice = findAll(root, (node) => "data-gap-notice" in node.props)[0];
    expect(notice?.props["data-gap-active"]).toBe(days[13]);
    expect(textOf(notice!)).toContain("Liste nur bis Platz 30 geprüft");
  });

  it("renders the gap notice below the SVG (non-overlapping), highlights the selected day, and dismisses cleanly (RANKH-168)", async () => {
    const listeners = new Map<string, Set<EventListener>>();
    const originalDocument = globalThis.document;
    globalThis.document = {
      addEventListener: (type: string, fn: EventListener) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
    } as unknown as Document;

    try {
      const root = await mountChart(
        {
          series: [line({ own: true, gaps: GAPS })],
          bridgeGaps: true,
        },
        346,
      );

      /* Initially no notice is shown. */
      expect(
        findAll(root, (node) => "data-gap-notice" in node.props),
      ).toHaveLength(0);

      /* Tap the 16. Dez. target. */
      const target = findAll(
        root,
        (node) =>
          node.tag === "button" &&
          String(node.props["data-gap-day"]).includes("2026-12-16"),
      )[0]!;
      (target.props.onClick as (event?: unknown) => void)({});
      await settle();

      const notice = findAll(
        root,
        (node) => "data-gap-notice" in node.props,
      )[0]!;
      expect(notice).toBeDefined();
      /* Must NOT float over the chart canvas. */
      expect(classOf(notice)).not.toContain("absolute");
      expect(notice.props.style).toBeUndefined();
      /* Must appear AFTER the SVG in document order. */
      const frame = root.children[0]!;
      const svgIndex = frame.children.findIndex((child) => child.tag === "svg");
      const noticeIndex = frame.children.indexOf(notice);
      expect(svgIndex).toBeGreaterThanOrEqual(0);
      expect(noticeIndex).toBeGreaterThan(svgIndex);

      /* Active day visual highlight mark is shown on the chart. */
      const activeMark = findAll(
        root,
        (node) => node.props["data-gap-active-mark"] === "2026-12-16",
      );
      expect(activeMark).toHaveLength(1);

      /* Tapping inside the notice scope keeps it open. */
      const pointerDownHandlers = [...(listeners.get("pointerdown") ?? [])];
      expect(pointerDownHandlers.length).toBeGreaterThan(0);
      for (const handler of pointerDownHandlers) {
        handler({
          target: { closest: () => ({}) },
        } as unknown as Event);
      }
      await settle();
      expect(
        findAll(root, (node) => "data-gap-notice" in node.props),
      ).toHaveLength(1);

      /* Tapping outside closes the notice immediately (touch & mouse). */
      for (const handler of pointerDownHandlers) {
        handler({
          target: { closest: () => null },
        } as unknown as Event);
      }
      await settle();
      expect(
        findAll(root, (node) => "data-gap-notice" in node.props),
      ).toHaveLength(0);

      /* Re-open and dismiss via Close button. */
      (target.props.onClick as (event?: unknown) => void)({});
      await settle();
      const closeBtn = findAll(
        root,
        (node) => "data-gap-close" in node.props,
      )[0]!;
      expect(classOf(closeBtn)).toContain("size-7");
      (closeBtn.props.onClick as () => void)();
      await settle();
      expect(
        findAll(root, (node) => "data-gap-notice" in node.props),
      ).toHaveLength(0);
    } finally {
      globalThis.document = originalDocument;
    }
  });
});
