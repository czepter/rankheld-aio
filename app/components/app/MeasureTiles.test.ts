import { describe, expect, it, beforeAll } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { loadMeasureSfc, warmMeasureView } from "../../test/measure-view";
import { findAll, mount, textOf, type TestNode } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const counts = { planned: 3, inProgress: 1, suggested: 1, active: 5, done: 2 };

async function setup(
  open: boolean,
  effect: { percent: number } | null,
  canOpen = true,
) {
  const component = await loadMeasureSfc("app/MeasureTiles.vue", {
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
  });
  const globals = {
    computed: vue.computed,
    ref: vue.ref,
    useI18n: () => ({ t: germanT }),
  };
  const strip = await loadSfc("app/components/rh/RhDetailKpiStrip.vue", {
    globals,
    render: true,
  });
  const kpi = await loadSfc("app/components/rh/RhKpi.vue", {
    globals,
    render: true,
    modules: {
      "~/utils/kpi-select": await import("../../utils/kpi-select"),
      "~~/shared/utils/rh-delta": await import("~~/shared/utils/rh-delta"),
    },
  });
  const pick = await loadSfc("app/components/rh/RhKpiPick.vue", {
    globals,
    render: true,
  });
  const opened: boolean[] = [];
  const root = mount(
    vue.defineComponent({
      render: () =>
        vue.h(
          component as never,
          {
            counts,
            effect,
            canOpen,
            open,
            "onUpdate:open": (value: boolean) => opened.push(value),
          },
          { default: () => vue.h("p", "Panel") },
        ),
    }),
    () => ({}),
    (app) => {
      uiKit(app);
      app.component("RhDetailKpiStrip", strip);
      app.component("RhKpi", kpi);
      app.component("RhKpiPick", pick);
      app.component("RhKpiChart", vue.defineComponent({ render: () => null }));
    },
  );
  return { root, opened };
}

const buttons = (root: TestNode) => findAll(root, (n) => n.tag === "button");

beforeAll(warmMeasureView, 30_000);

describe("MeasureTiles", () => {
  it("shows the five numbers of the board", async () => {
    const { root } = await setup(false, { percent: 9 });
    const text = textOf(root);
    for (const part of [
      "Offen 3",
      "In Arbeit 1",
      "Vorgeschlagen 1",
      "Erledigt 2 letzte 90 Tage",
      "Wirkung +9 % Klicks, 14 Tage danach",
    ]) {
      expect(text).toContain(part);
    }
  });

  it("shows a dash as the effect without a basis", async () => {
    const { root } = await setup(false, null);
    expect(textOf(root)).toContain("Wirkung – Klicks, 14 Tage danach");
  });

  it("shows the panel only while there is something done to show", async () => {
    expect(textOf((await setup(true, null, true)).root)).toContain("Panel");
    expect(textOf((await setup(true, null, false)).root)).not.toContain(
      "Panel",
    );
  });

  it("makes only Erledigt a button, named for what it opens", async () => {
    const { root } = await setup(false, null);
    const found = buttons(root);
    expect(found).toHaveLength(1);
    expect(found[0]!.props["aria-label"]).toBe("Erledigte Maßnahmen zeigen");
    expect(found[0]!.props["aria-expanded"]).toBe(false);
  });

  it("opens and closes through that tile", async () => {
    const closed = await setup(false, null);
    (buttons(closed.root)[0]!.props.onClick as () => void)();
    expect(closed.opened).toEqual([true]);

    const open = await setup(true, null);
    expect(buttons(open.root)[0]!.props["aria-expanded"]).toBe(true);
    (buttons(open.root)[0]!.props.onClick as () => void)();
    expect(open.opened).toEqual([false]);
  });
});
