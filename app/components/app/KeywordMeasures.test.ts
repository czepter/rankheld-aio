import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, settle, textOf } from "../../test/mount";
import { germanT } from "../../test/locale-t";
import * as counts from "../../composables/useMeasureCount";
import * as match from "../../utils/keyword-detail-match";
import * as types from "../../../shared/types/measures";
import type { MeasureDto } from "../../../shared/types/measures";

const measure = (over: Partial<MeasureDto>): MeasureDto => ({
  id: "m1",
  title: "Hauptinhalt ausbauen",
  description: "",
  status: "planned",
  priority: null,
  keywords: [{ text: "Hochzeitsfotografie  Jena", trackedId: null }],
  pages: [],
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-14T10:00:00.000Z",
  doneOn: null,
  evidence: null,
  effect: null,
  ...over,
});

async function render(measures: MeasureDto[], gate?: Promise<void>) {
  const completed: MeasureDto[] = [];
  const changed: number[] = [];
  const root = await loadSfc("app/components/app/KeywordMeasures.vue", {
    modules: {
      "~/composables/useMeasureCount": counts,
      "~/utils/keyword-detail-match": match,
      "~~/shared/types/measures": types,
    },
    globals: {
      ref: vue.ref,
      watch: vue.watch,
      useI18n: () => ({ t: germanT }),
      useLocalePath: () => (path: string) => path,
      useAsyncData: () => ({ data: vue.ref({ measures }) }),
      $fetch: async () => ({ measures }),
      useMeasureActions: () => ({
        complete: async (
          target: MeasureDto,
          onChange: (next: MeasureDto) => void,
        ) => {
          await gate;
          const next = {
            ...target,
            status: "done" as const,
            doneOn: "2026-12-15",
          };
          completed.push(next);
          onChange(next);
          return true;
        },
      }),
    },
    render: true,
  });
  const tree = mount(
    root,
    () => ({
      projectId: "p1",
      keyword: "hochzeitsfotografie jena",
      onChanged: () => changed.push(1),
    }),
    (app) => {
      const a = app as never as {
        component: (n: string, c: unknown) => void;
        config: { globalProperties: Record<string, unknown> };
      };
      a.config.globalProperties.$t = germanT;
      const slotted = (tag: string) =>
        vue.defineComponent({
          props: [
            "title",
            "linkTo",
            "linkLabel",
            "to",
            "done",
            "disabled",
            "label",
            "status",
          ],
          emits: ["toggle"],
          setup:
            (p: Record<string, unknown>, { slots, emit }) =>
            () =>
              vue.h(
                tag,
                {
                  "data-link": p.linkTo ?? p.to,
                  "data-done": p.done,
                  "data-disabled": p.disabled,
                  "data-label": p.label,
                  onClick: () => emit("toggle"),
                },
                [
                  p.title,
                  p.linkLabel,
                  p.status,
                  (slots.default as undefined | (() => never))?.(),
                ] as never,
              ),
        });
      a.component("RhRowList", slotted("section"));
      a.component("AppMeasureTick", slotted("button"));
      a.component("AppMeasureStatusChip", slotted("em"));
      a.component("NuxtLink", slotted("a"));
    },
  );
  await settle();
  return { tree, completed, changed };
}

describe("KeywordMeasures", () => {
  it("draws nothing without a measure of this keyword", async () => {
    const { tree } = await render([
      measure({ keywords: [{ text: "anderes keyword", trackedId: null }] }),
    ]);
    expect(findAll(tree, (n) => n.tag === "section")).toHaveLength(0);
  });

  it("lists active measures of the keyword, matched like the notes are", async () => {
    const { tree } = await render([
      measure({ id: "a" }),
      measure({ id: "b", title: "Fertig", status: "done" }),
      measure({ id: "c", title: "Verworfen", status: "dismissed" }),
      measure({ id: "d", title: "Anderes", keywords: [] }),
    ]);
    const text = textOf(tree);
    expect(text).toContain("Maßnahmen");
    expect(text).toContain("Hauptinhalt ausbauen");
    expect(text).not.toContain("Fertig");
    expect(text).not.toContain("Verworfen");
    expect(text).not.toContain("Anderes");
    const section = findAll(tree, (n) => n.tag === "section")[0]!;
    expect(section.props["data-link"]).toBe(
      "/project/p1/measures?keyword=hochzeitsfotografie%20jena",
    );
    const link = findAll(tree, (n) => n.tag === "a")[0]!;
    expect(link.props["data-link"]).toBe("/project/p1/measures?measure=a");
  });

  it("gives a suggested measure no tick", async () => {
    const { tree } = await render([measure({ status: "suggested" })]);
    expect(findAll(tree, (n) => n.tag === "button")).toHaveLength(0);
    expect(textOf(tree)).toContain("suggested");
  });

  it("ticks, keeps the row ticked and tells the page to refresh its notes", async () => {
    const { tree, completed, changed } = await render([measure({})]);
    const tick = findAll(tree, (n) => n.tag === "button")[0]!;
    expect(tick.props["data-label"]).toBe("Hauptinhalt ausbauen erledigt");
    (tick.props.onClick as () => void)();
    await settle();
    expect(completed).toHaveLength(1);
    expect(changed).toHaveLength(1);
    const after = findAll(tree, (n) => n.tag === "button")[0]!;
    expect(after.props["data-done"]).toBe(true);
    expect(after.props["data-disabled"]).toBe(true);
  });

  it("sends one request for a double tick and disables the tick meanwhile", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { tree, completed } = await render([measure({})], gate);
    const tick = findAll(tree, (n) => n.tag === "button")[0]!;
    (tick.props.onClick as () => void)();
    (tick.props.onClick as () => void)();
    await settle();
    expect(
      findAll(tree, (n) => n.tag === "button")[0]!.props["data-disabled"],
    ).toBe(true);
    release();
    await settle();
    expect(completed).toHaveLength(1);
  });
});
