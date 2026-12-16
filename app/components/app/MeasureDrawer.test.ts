import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
  typeInto,
  vModelText,
  type TestNode,
} from "../../test/mount";
import { germanT } from "../../test/locale-t";
import * as isoDay from "../../utils/iso-day";
import * as types from "../../../shared/types/measures";
import type { MeasureDto } from "../../../shared/types/measures";

const stored = (over: Partial<MeasureDto> = {}): MeasureDto => ({
  id: "m1",
  title: "Hauptinhalt ausbauen",
  description: "Mehr Text",
  status: "planned",
  priority: "high",
  keywords: [{ text: "hochzeitsfotografie jena", trackedId: "t1" }],
  pages: [{ url: "https://site.de/jena/", pageId: "pg1" }],
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-14T10:00:00.000Z",
  doneOn: null,
  evidence: null,
  effect: null,
  ...over,
});

type Calls = { create: unknown[]; patch: { id: string; body: unknown }[] };

async function render(
  props: Record<string, unknown> = {},
  { fail = false, gate }: { fail?: boolean; gate?: Promise<void> } = {},
) {
  const calls: Calls = { create: [], patch: [] };
  const openEvents: boolean[] = [];
  let closeSheet = () => {};
  const saved: unknown[] = [];
  const vShow = { beforeMount() {}, updated() {} };
  const token = await loadSfc("app/components/app/MeasureTokenField.vue", {
    modules: { vue: { ...vue, vModelText, vShow } },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      useI18n: () => ({ t: germanT }),
    },
    render: true,
  });
  const drawer = await loadSfc("app/components/app/MeasureDrawer.vue", {
    modules: {
      vue: { ...vue, vModelText },
      "~/components/ui/sheet": {
        Sheet: vue.defineComponent({
          props: ["open"],
          emits: ["update:open"],
          setup: (_p, { slots, emit }) => {
            closeSheet = () => emit("update:open", false);
            return () => vue.h("div", (slots.default as () => never)());
          },
        }),
        SheetContent: vue.defineComponent({
          setup:
            (_p, { slots }) =>
            () =>
              vue.h("div", (slots.default as () => never)()),
        }),
        SheetTitle: vue.defineComponent({
          setup:
            (_p, { slots }) =>
            () =>
              vue.h("h2", (slots.default as () => never)()),
        }),
      },
      "~/utils/iso-day": isoDay,
      "~~/shared/types/measures": types,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      useI18n: () => ({ t: germanT }),
      useReturnFocus: () => {},
      $fetch: async (url: string) =>
        url.endsWith("/tracked-keywords")
          ? {
              keywords: [
                { keyword: "hochzeitsfotografie jena" },
                { keyword: "fotograf weimar" },
              ],
            }
          : { pages: [{ id: "pg1", url: "https://site.de/jena/" }] },
      useMeasureActions: () => ({
        create: async (body: unknown) => {
          await gate;
          if (fail) throw new Error("boom");
          calls.create.push(body);
          return { measure: stored(), created: true };
        },
        patch: async (id: string, body: unknown) => {
          if (fail) throw new Error("boom");
          calls.patch.push({ id, body });
          return stored();
        },
      }),
    },
    render: true,
  });
  const tree = mount(
    drawer,
    () => ({
      projectId: "p1",
      open: true,
      "onUpdate:open": (value: boolean) => openEvents.push(value),
      onSaved: (result: unknown) => saved.push(result),
      ...props,
    }),
    (app) => {
      const a = app as never as {
        component: (n: string, c: unknown) => void;
        config: { globalProperties: Record<string, unknown> };
      };
      a.config.globalProperties.$t = germanT;
      a.component("Icon", { render: () => null });
      a.component("AppMeasureTokenField", token);
      a.component(
        "RhButton",
        vue.defineComponent({
          setup:
            (_p, { slots, attrs }) =>
            () =>
              vue.h("button", attrs, (slots.default as () => never)()),
        }),
      );
      const passThrough = (tag: string) =>
        vue.defineComponent({
          setup:
            (_p, { slots }) =>
            () =>
              vue.h(tag, slots.default?.() as never),
        });
      a.component(
        "Select",
        vue.defineComponent({
          props: ["modelValue"],
          emits: ["update:modelValue"],
          setup:
            (p: { modelValue: string }, { slots, emit }) =>
            () =>
              vue.h(
                "div",
                {
                  "data-select": p.modelValue,
                  pick: (v: string) => emit("update:modelValue", v),
                },
                slots.default?.() as never,
              ),
        }),
      );
      for (const name of ["SelectTrigger", "SelectValue", "SelectContent"])
        a.component(name, passThrough("div"));
      a.component(
        "SelectItem",
        vue.defineComponent({
          props: ["value"],
          setup:
            (p: { value: string }, { slots }) =>
            () =>
              vue.h("option", { value: p.value }, slots.default?.() as never),
        }),
      );
    },
  );
  await settle();
  return { tree, calls, saved, openEvents, closeSheet: () => closeSheet() };
}

const byPlaceholder = (tree: TestNode, text: string) =>
  findAll(tree, (n) => n.props.placeholder === text)[0]!;
const selects = (tree: TestNode) =>
  findAll(tree, (n) => "data-select" in n.props);
const pick = (select: TestNode, value: string) =>
  (select.props.pick as (v: string) => void)(value);
const submit = async (tree: TestNode) => {
  const form = findAll(tree, (n) => n.tag === "form")[0]!;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
  await settle();
};
const button = (tree: TestNode, label: string) =>
  findAll(tree, (n) => n.tag === "button").find((n) => textOf(n) === label)!;

describe("MeasureDrawer", () => {
  it("creates: the button waits for a title, then sends the form", async () => {
    const { tree, calls, saved } = await render();
    expect(textOf(tree)).toContain("Maßnahme anlegen");
    expect(isDisabled(button(tree, "Maßnahme anlegen"))).toBe(true);
    typeInto(
      byPlaceholder(tree, "Was soll gemacht werden?"),
      "  LCP verbessern ",
    );
    typeInto(byPlaceholder(tree, "Was soll sich ändern?"), "Bild komprimieren");
    pick(selects(tree)[1]!, "medium");
    await settle();
    await submit(tree);
    expect(calls.create).toEqual([
      {
        title: "LCP verbessern",
        description: "Bild komprimieren",
        status: "planned",
        priority: "medium",
        keywords: [],
        pages: [],
      },
    ]);
    expect(saved).toEqual([{ measure: stored(), created: true }]);
  });

  it("takes a typed keyword and page without a click on a suggestion", async () => {
    const { tree, calls } = await render({ defaultTitle: "Titel" });
    typeInto(byPlaceholder(tree, "Keyword suchen"), "fotograf weimar");
    typeInto(byPlaceholder(tree, "Seite suchen"), "https://x.de/a,b/");
    await settle();
    await submit(tree);
    expect(calls.create[0]).toMatchObject({
      keywords: ["fotograf weimar"],
      pages: ["https://x.de/a,b/"],
    });
  });

  it("with a comparison shows keyword and path read-only and sends the gap", async () => {
    const { tree, calls } = await render({
      comparison: { id: "c1", gapKey: "wordCount" },
      defaultTitle: "Hauptinhalt ausbauen",
      defaultKeywords: ["hochzeitsfotografie jena"],
      defaultPages: ["https://site.de/jena/"],
    });
    const text = textOf(tree);
    expect(text).toContain("Betrifft");
    expect(text).toContain("hochzeitsfotografie jena");
    expect(text).toContain("/jena/");
    expect(
      findAll(tree, (n) => n.props.placeholder === "Keyword suchen"),
    ).toHaveLength(0);
    await submit(tree);
    expect(calls.create).toEqual([
      {
        title: "Hauptinhalt ausbauen",
        description: "",
        status: "planned",
        priority: null,
        comparison: { id: "c1", gapKey: "wordCount" },
      },
    ]);
  });

  it("asks for the day only when done, and sends it", async () => {
    const { tree, calls } = await render({ defaultTitle: "Titel" });
    expect(findAll(tree, (n) => n.props.type === "date")).toHaveLength(0);
    pick(selects(tree)[0]!, "done");
    await settle();
    const date = findAll(tree, (n) => n.props.type === "date")[0]!;
    expect(date.props.max).toBe(isoDay.toIsoDay(new Date()));
    typeInto(date, "2026-12-01");
    await settle();
    await submit(tree);
    expect(calls.create[0]).toMatchObject({
      status: "done",
      doneOn: "2026-12-01",
    });
  });

  it("edits: only changed fields go out, and the stored status of a suggestion stays", async () => {
    const { tree, calls, saved } = await render({
      measure: stored({ status: "suggested" }),
    });
    expect(textOf(tree)).toContain("Maßnahme bearbeiten");
    expect(textOf(tree)).toContain("Speichern");
    expect(selects(tree)[0]!.props["data-select"]).toBe("suggested");
    expect(textOf(tree)).toContain("Vorgeschlagen");
    typeInto(byPlaceholder(tree, "Was soll gemacht werden?"), "Neuer Titel");
    await settle();
    await submit(tree);
    expect(calls.patch).toEqual([{ id: "m1", body: { title: "Neuer Titel" } }]);
    expect(saved).toEqual([{ measure: stored(), created: false }]);
  });

  it("edits: changing the status to done sends the day with it", async () => {
    const { tree, calls } = await render({ measure: stored() });
    pick(selects(tree)[0]!, "done");
    await settle();
    await submit(tree);
    expect(calls.patch).toEqual([
      {
        id: "m1",
        body: { status: "done", doneOn: isoDay.toIsoDay(new Date()) },
      },
    ]);
  });

  it("edits: removing a keyword sends the new list", async () => {
    const { tree, calls } = await render({ measure: stored() });
    click(tree, "hochzeitsfotografie jena");
    await settle();
    await submit(tree);
    expect(calls.patch).toEqual([{ id: "m1", body: { keywords: [] } }]);
  });

  it("shows an alert when saving fails and stays open for another try", async () => {
    const { tree, saved } = await render(
      { defaultTitle: "Titel" },
      { fail: true },
    );
    await submit(tree);
    const alert = findAll(tree, (n) => n.props.role === "alert")[0]!;
    expect(textOf(alert)).toBe("Die Maßnahme konnte nicht gespeichert werden.");
    expect(saved).toEqual([]);
    expect(isDisabled(button(tree, "Maßnahme anlegen"))).toBe(false);
  });

  it("cannot be closed while it saves, so the answer is not credited to the next one", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { tree, saved, openEvents, closeSheet } = await render(
      { defaultTitle: "Titel" },
      { gate },
    );
    const pending = submit(tree);
    await settle();
    expect(isDisabled(button(tree, "Abbrechen"))).toBe(true);
    closeSheet();
    expect(openEvents).toEqual([]);

    release();
    await pending;
    await settle();
    expect(saved).toHaveLength(1);
    expect(openEvents).toEqual([false]);
  });

  it("reads a typed path against the known pages", async () => {
    const { tree, calls } = await render({
      defaultTitle: "Titel",
      domain: "other.de",
    });
    typeInto(byPlaceholder(tree, "Seite suchen"), "/preise/");
    await settle();
    await submit(tree);
    expect(calls.create[0]).toMatchObject({
      pages: ["https://site.de/preise/"],
    });
  });
});
