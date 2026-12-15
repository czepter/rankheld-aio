import { describe, expect, it } from "vitest";

import { vue } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { comparisonOf, pageOf } from "../../test/page-comparison-fixture";
import {
  loadParts,
  loadPart,
  registerKit,
} from "../../test/page-comparison-render";

const gap = (over: Record<string, unknown> = {}) => ({
  key: "wordCount",
  area: "content" as const,
  pointsLost: 5,
  ownPoints: 1,
  bestRivalPoints: 6,
  ownWorseThanBoth: true,
  values: [420, 1840, 1260],
  ...over,
});

const cmp = (gaps: ReturnType<typeof gap>[]) =>
  comparisonOf([pageOf(0), pageOf(1), pageOf(2)], { gaps });

type Saved = {
  measure: {
    id: string;
    title: string;
    status: string;
    evidence?: { gapKey: string };
  };
  created: boolean;
};

async function render(
  gaps: ReturnType<typeof gap>[],
  existing: Record<string, { id: string; title: string; status: string }> = {},
  fail = false,
  focused: string[] = [],
) {
  const drawer: {
    props: Record<string, unknown>;
    emit?: (e: "saved", r: Saved) => void;
  } = {
    props: {},
  };
  const Drawer = vue.defineComponent({
    props: [
      "open",
      "projectId",
      "comparison",
      "defaultTitle",
      "defaultKeywords",
      "defaultPages",
    ],
    emits: ["update:open", "saved"],
    setup(props, { emit }) {
      drawer.props = props;
      drawer.emit = emit as never;
      return () => vue.h("aside");
    },
  });
  const requests: string[] = [];
  const toasts: string[] = [];
  const root = await loadPart("PageComparisonGaps", {
    nextTick: vue.nextTick,
    watch: vue.watch,
    $fetch: async (url: string) => {
      requests.push(url);
      if (fail) throw new Error("offline");
      return { measures: existing };
    },
    document: {
      querySelector: (selector: string) => ({
        focus: () => focused.push(selector),
      }),
    },
    useLocalePath: () => (path: string) => path,
    useNuxtApp: () => ({
      $toast: { success: (text: string) => toasts.push(text) },
    }),
  });
  const parts = await loadParts();
  const tree = mount(
    root,
    () => ({
      cmp: cmp(gaps),
      projectId: "p1",
      ownUrl: "https://site-0.de/hochzeitsfotograf-jena/",
      keyword: "hochzeitsfotografie jena",
    }),
    (app) => {
      registerKit(app as never);
      app.component("AppMeasureDrawer", Drawer);
      app.component(
        "AppMeasureStatusChip",
        vue.defineComponent({
          props: ["status"],
          setup: (p: { status: string }) => () => vue.h("em", p.status),
        }),
      );
      app.component(
        "NuxtLink",
        vue.defineComponent({
          props: ["to"],
          setup:
            (p: { to: unknown }, { slots }) =>
            () =>
              vue.h(
                "a",
                { "data-to": JSON.stringify(p.to) },
                (slots.default as () => never)(),
              ),
        }),
      );
      for (const [name, part] of Object.entries(parts)) {
        app.component(name, part as never);
      }
    },
  );
  await settle();
  return { tree, drawer, requests, toasts };
}

describe("PageComparisonGaps", () => {
  it("draws nothing without gaps", async () => {
    const { tree } = await render([]);
    expect(findAll(tree, (n) => n.tag === "section")).toHaveLength(0);
  });

  it("shows title, area and the values of every page", async () => {
    const { tree } = await render([gap()]);
    const text = textOf(tree);
    expect(text).toContain("Größte Abstände");
    expect(text).toContain("Wörter im Hauptinhalt");
    expect(text).toContain("Inhalt");
    expect(text).toContain("420");
    expect(text).toContain("1.840");
    expect(text).toContain("1.260");
  });

  it("links the area to its section", async () => {
    const { tree } = await render([
      gap({
        area: "trust",
        key: "authorDate",
        values: ["none", "both", "date_only"],
      }),
    ]);
    const link = findAll(tree, (n) => n.tag === "a")[0]!;
    expect(link.props.href).toBe("#vertrauen");
  });

  it("reddens the own value only", async () => {
    const { tree } = await render([gap()]);
    const red = findAll(tree, (n) =>
      String(n.props.class ?? "").includes("text-red"),
    );
    expect(red.map(textOf)).toEqual(["420"]);
  });

  it("loads the measures of the comparison once", async () => {
    const { requests } = await render([gap()]);
    expect(requests).toEqual(["/api/projects/p1/page-comparisons/c1/measures"]);
  });

  it("opens the drawer for the gap and then shows the measure", async () => {
    const { tree, drawer, toasts } = await render([gap()]);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    expect(drawer.props.open).toBe(true);
    expect(drawer.props.comparison).toEqual({ id: "c1", gapKey: "wordCount" });
    expect(drawer.props.defaultTitle).toBe("Hauptinhalt ausbauen");
    expect(drawer.props.defaultKeywords).toEqual(["hochzeitsfotografie jena"]);
    expect(drawer.props.defaultPages).toEqual([
      "https://site-0.de/hochzeitsfotograf-jena/",
    ]);
    drawer.emit!("saved", {
      measure: { id: "m1", title: "Hauptinhalt ausbauen", status: "planned" },
      created: true,
    });
    await settle();
    expect(toasts).toEqual(["Maßnahme angelegt"]);
    expect(textOf(tree)).toContain("planned");
    expect(textOf(tree)).toContain("Öffnen");
    expect(textOf(tree)).not.toContain("Als Maßnahme anlegen");
  });

  it("moves the focus to the link of the saved row once the drawer is closed", async () => {
    const focused: string[] = [];
    const { tree, drawer } = await render([gap()], {}, false, focused);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    drawer.emit!("saved", {
      measure: { id: "m1", title: "x", status: "planned" },
      created: true,
    });
    await settle();
    expect(focused).toEqual([]);
    (drawer.emit as unknown as (e: string, open: boolean) => void)(
      "update:open",
      false,
    );
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(focused).toEqual(['[data-measure-link="wordCount"]']);
  });

  it("leaves the focus alone when the drawer closes without a save", async () => {
    const focused: string[] = [];
    const { tree, drawer } = await render([gap()], {}, false, focused);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    (drawer.emit as unknown as (e: string, open: boolean) => void)(
      "update:open",
      false,
    );
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(focused).toEqual([]);
  });

  it("credits the answer to the gap the measure was made for, not to the one opened since", async () => {
    const { tree, drawer } = await render([
      gap(),
      gap({ key: "images", area: "content" }),
    ]);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    drawer.emit!("saved", {
      measure: {
        id: "m1",
        title: "Bilder",
        status: "planned",
        evidence: { gapKey: "images" },
      },
      created: true,
    });
    await settle();
    /* The row of the images has the measure, the opened one still offers it. */
    expect(textOf(tree)).toContain(
      "Wörter im Hauptinhalt Inhalt · Als Maßnahme anlegen",
    );
    expect(textOf(tree)).toContain(
      "Bilder ohne Alt-Text Inhalt · planned Öffnen",
    );
  });

  it("says when the gap already had a measure", async () => {
    const { tree, drawer, toasts } = await render([gap()]);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    drawer.emit!("saved", {
      measure: { id: "m1", title: "x", status: "in_progress" },
      created: false,
    });
    await settle();
    expect(toasts).toEqual(["Dazu gibt es schon eine Maßnahme"]);
  });

  it("shows status and a link to the measure for a gap that has one", async () => {
    const { tree } = await render([gap()], {
      wordCount: { id: "m7", title: "x", status: "in_progress" },
    });
    expect(textOf(tree)).toContain("in_progress");
    const link = findAll(
      tree,
      (n) => n.tag === "a" && textOf(n) === "Öffnen",
    )[0]!;
    expect(JSON.parse(String(link.props["data-to"]))).toEqual({
      path: "/project/p1/measures",
      query: { measure: "m7" },
    });
    expect(textOf(tree)).not.toContain("Als Maßnahme anlegen");
  });

  it("offers to create when loading the measures fails", async () => {
    const { tree } = await render([gap()], {}, true);
    expect(textOf(tree)).toContain("Als Maßnahme anlegen");
  });
});
