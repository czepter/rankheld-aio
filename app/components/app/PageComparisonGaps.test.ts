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

async function render(gaps: ReturnType<typeof gap>[]) {
  const dialog: { props: Record<string, unknown>; emit?: (e: "created") => void } = {
    props: {},
  };
  const NoteDialog = vue.defineComponent({
    props: ["open", "projectId", "defaultKeywords", "defaultPages", "defaultNote"],
    emits: ["update:open", "created"],
    setup(props, { emit }) {
      dialog.props = props;
      dialog.emit = emit as never;
      return () => vue.h("aside");
    },
  });
  const root = await loadPart("PageComparisonGaps", {
    nextTick: vue.nextTick,
    watch: vue.watch,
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
      app.component("AppNoteCreateDialog", NoteDialog);
      for (const [name, part] of Object.entries(parts)) {
        app.component(name, part as never);
      }
    },
  );
  return { tree, dialog };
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
    const { tree } = await render([gap({ area: "trust", key: "authorDate", values: ["none", "both", "date_only"] })]);
    const link = findAll(tree, (n) => n.tag === "a")[0]!;
    expect(link.props.href).toBe("#vertrauen");
  });

  it("reddens the own value only", async () => {
    const { tree } = await render([gap()]);
    const red = findAll(tree, (n) => String(n.props.class ?? "").includes("text-red"));
    expect(red.map(textOf)).toEqual(["420"]);
  });

  it("opens the note dialog with the gap as text, then says it was created", async () => {
    const { tree, dialog } = await render([gap()]);
    click(tree, "Als Maßnahme anlegen");
    await settle();
    expect(dialog.props.open).toBe(true);
    expect(dialog.props.defaultNote).toBe(
      "Wörter im Hauptinhalt: 420 gegen 1.840 und 1.260",
    );
    expect(dialog.props.defaultKeywords).toEqual(["hochzeitsfotografie jena"]);
    expect(dialog.props.defaultPages).toEqual([
      "https://site-0.de/hochzeitsfotograf-jena/",
    ]);
    dialog.emit!("created");
    await settle();
    expect(textOf(tree)).toContain("Notiz angelegt");
    expect(textOf(tree)).not.toContain("Als Maßnahme anlegen");
  });
});
