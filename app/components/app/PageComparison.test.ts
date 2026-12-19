/* The small shared parts of the comparison: card, row, cell, head, heads. */
import { describe, expect, it } from "vitest";

import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import * as columns from "~~/shared/utils/page-comparison-columns";
import * as lighthouse from "~~/shared/utils/page-comparison-lighthouse";
import * as rows from "~~/shared/utils/page-comparison-rows";
import * as standing from "~~/shared/utils/page-comparison-standing-view";
import type { Cell, CompareRow } from "~~/shared/utils/page-comparison-rows";

const modules = {
  "~~/shared/utils/page-comparison-columns": columns,
  "~~/shared/utils/page-comparison-lighthouse": lighthouse,
  "~~/shared/utils/page-comparison-rows": rows,
  "~~/shared/utils/page-comparison-standing-view": standing,
};
const globals = { computed: vue.computed, ref: vue.ref };

const load = (name: string) =>
  loadSfc(`app/components/app/${name}.vue`, { modules, globals, render: true });

const meter = vue.defineComponent({
  props: ["pct", "color"],
  setup: (props: { pct: number; color: string }) => () =>
    vue.h("i", { class: `meter ${props.color}`, "data-pct": props.pct }),
});

async function render(
  name: string,
  props: Record<string, unknown>,
  slots: Record<string, () => unknown> = {},
) {
  const children = {
    AppPageComparisonSwatch: await load("PageComparisonSwatch"),
    AppPageComparisonCell: await load("PageComparisonCell"),
    AppPageComparisonColumnHead: await load("PageComparisonColumnHead"),
  };
  const root = await load(name);
  const app = vue.createSSRApp({
    render: () => vue.h(root as never, props, slots as never),
  });
  app.config.globalProperties.$t = germanT as never;
  app.component("Icon", {
    props: ["name"],
    setup: (p: Record<string, unknown>) => () =>
      vue.h("svg", { "data-icon": p.name }),
  });
  app.component("RhMeter", meter);
  app.component("RhChip", {
    setup:
      (_p: unknown, { slots: s }: { slots: { default?: () => unknown } }) =>
      () =>
        vue.h("em", s.default?.() as never),
  });
  for (const [key, value] of Object.entries(children)) {
    app.component(key, value as never);
  }
  return renderToString(app);
}

const tone = { best: false, bad: false };
const text = (slot: number, value: string, over: Partial<Cell> = {}): Cell => ({
  slot,
  kind: "text",
  text: value,
  tone,
  na: false,
  ...over,
});

const column = (over: Partial<columns.ColumnModel> = {}) =>
  ({
    slot: 0,
    color: "blue",
    domain: "beispiel-studio.de",
    path: "/hochzeitsfotograf-jena/",
    isOwn: true,
    rank: 19,
    scoreTotal: 38,
    scoreText: "38",
    rankText: "Platz 19",
    subText: "von 100 · Platz 19",
    status: "done",
    statusReason: null,
    progressPct: 100,
    reasonKind: null,
    blocked: false,
    read: true,
    ...over,
  }) as columns.ColumnModel;

describe("PageComparisonCard", () => {
  it("renders the heading with its id and the content", async () => {
    const html = await render(
      "PageComparisonCard",
      { id: "inhalt", title: "Inhalt" },
      { default: () => "ROWS" },
    );
    expect(html).toContain('<h2 id="inhalt"');
    expect(html).toContain("Inhalt");
    expect(html).toContain("ROWS");
    expect(html).not.toContain("border-b border-line-soft py-3");
  });

  it("draws a control bar for a hint or controls", async () => {
    const html = await render(
      "PageComparisonCard",
      { title: "Lighthouse", hint: "Labor · Median aus 3 Läufen" },
      { controls: () => "SEG" },
    );
    expect(html).toContain("Labor · Median aus 3 Läufen");
    expect(html).toContain("SEG");
  });
});

describe("PageComparisonCell", () => {
  const cell = (c: Cell) => render("PageComparisonCell", { cell: c });

  it("prints text", async () => {
    expect(await cell(text(0, "1.840"))).toContain("1.840");
  });

  it("marks best and bad", async () => {
    expect(
      await cell(text(1, "9", { tone: { best: true, bad: false } })),
    ).toContain("font-medium");
    expect(
      await cell(text(0, "9", { tone: { best: false, bad: true } })),
    ).toContain("text-red");
  });

  it("draws a muted dash for an unavailable cell", async () => {
    const html = await cell(text(0, "–", { na: true }));
    expect(html).toContain("text-fg-3");
    expect(html).toContain("–");
  });

  it("draws a tick or a cross with its word", async () => {
    const yes = await cell({ ...text(0, "genau"), kind: "yesno", yes: true });
    expect(yes).toContain("lucide:check");
    expect(yes).toContain("genau");
    const no = await cell({ ...text(0, "keine"), kind: "yesno", yes: false });
    expect(no).toContain("lucide:x");
  });

  it("draws a light dot with the value", async () => {
    const html = await cell({
      ...text(0, "3,9 s"),
      kind: "light",
      light: "y",
    });
    expect(html).toContain("bg-amber");
    expect(html).toContain("3,9 s");
  });

  it("draws the number and a bar in the column colour", async () => {
    const html = await render("PageComparisonCell", {
      cell: { ...text(1, "26"), kind: "bar", pct: 87 },
      color: "orange",
    });
    expect(html).toContain("26");
    expect(html).toContain('data-pct="87"');
    expect(html).toContain("meter orange");
  });

  it("draws chips", async () => {
    const html = await cell({
      ...text(0, ""),
      kind: "chips",
      chips: ["a", "b"],
    });
    expect(html).toContain("<em>a</em>");
    expect(html).toContain("<em>b</em>");
  });
});

describe("PageComparisonRow", () => {
  const row = (count: 2 | 3): CompareRow => ({
    key: "k",
    label: "Wörter im Hauptinhalt",
    sub: "Inhalt",
    cells: Array.from({ length: count }, (_, i) =>
      text(i, `v${i}`, i === 0 ? { tone: { best: false, bad: true } } : {}),
    ),
  });

  it("renders the label, the sub line and one cell per page", async () => {
    const html = await render("PageComparisonRow", { row: row(3), cols: 3 });
    expect(html).toContain("Wörter im Hauptinhalt");
    expect(html).toContain("Inhalt");
    expect(html).toContain("v0");
    expect(html).toContain("v2");
    expect(html).toContain("repeat(3,minmax(0,1fr))");
    expect(html).toContain("grid-cols-3");
    expect(html).toContain("text-red");
  });

  it("uses two columns for one rival", async () => {
    const html = await render("PageComparisonRow", { row: row(2), cols: 2 });
    expect(html).toContain("repeat(2,minmax(0,1fr))");
    expect(html).not.toContain("v2");
  });

  it("puts a swatch in front of each cell for the phone", async () => {
    const html = await render("PageComparisonRow", { row: row(2), cols: 2 });
    expect(html.match(/md:hidden/g)).toHaveLength(2);
  });

  it("offers a slot under the label", async () => {
    const html = await render(
      "PageComparisonRow",
      { row: row(2), cols: 2 },
      { "label-action": () => "LOAD" },
    );
    expect(html).toContain("LOAD");
  });

  it("keeps an unavailable cell muted", async () => {
    const html = await render("PageComparisonRow", {
      row: { key: "k", label: "L", cells: [text(0, "–", { na: true })] },
      cols: 2,
    });
    expect(html).toContain("text-fg-3");
  });
});

describe("PageComparisonColumnHead", () => {
  it("shows domain, Du chip, path, big score and the small line apart", async () => {
    const html = await render("PageComparisonColumnHead", { column: column() });
    expect(html).toContain("beispiel-studio.de");
    expect(html).toContain(">Du</em>");
    expect(html).toContain('title="/hochzeitsfotograf-jena/"');
    expect(html).toContain(">38</span>");
    expect(html).toContain("<span>von 100 · Platz 19</span>");
    expect(html).toContain("border-blue");
  });

  it("has no Du chip on a rival and shows a dash without a score", async () => {
    const html = await render("PageComparisonColumnHead", {
      column: column({
        isOwn: false,
        color: "grey",
        scoreText: "–",
        subText: "Platz 2",
      }),
    });
    expect(html).not.toContain("Du");
    expect(html).toContain(">–</span>");
    expect(html).toContain("border-grey-series");
  });

  it("draws the progress meter only while running", async () => {
    expect(
      await render("PageComparisonColumnHead", { column: column() }),
    ).not.toContain("meter");
    const running = await render("PageComparisonColumnHead", {
      column: column({ progressPct: 60 }),
      running: true,
    });
    expect(running).toContain('data-pct="60"');
  });
});

describe("PageComparisonHeads", () => {
  it("lays out three columns, pinned to the top of the panel", async () => {
    const html = await render("PageComparisonHeads", {
      columns: [
        column(),
        column({ slot: 1, domain: "a.de", color: "orange", isOwn: false }),
        column({ slot: 2, domain: "b.de", color: "grey", isOwn: false }),
      ],
    });
    expect(html).toContain("a.de");
    expect(html).toContain("b.de");
    expect(html).toContain("md:sticky");
    expect(html).toContain("md:top-0");
    expect(html).toContain("repeat(3,minmax(0,1fr))");
  });

  it("lays out two columns for one rival", async () => {
    const html = await render("PageComparisonHeads", {
      columns: [column(), column({ slot: 1, domain: "a.de", isOwn: false })],
    });
    expect(html).toContain("repeat(2,minmax(0,1fr))");
    expect(html).not.toContain("repeat(3,minmax(0,1fr))");
  });
});

describe("PageComparisonSwatch", () => {
  it("takes the column colour", async () => {
    expect(await render("PageComparisonSwatch", { color: "orange" })).toContain(
      "bg-orange",
    );
  });
});
