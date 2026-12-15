import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { germanT, localeT } from "../../test/locale-t";
import { MEASURE_STATUSES } from "../../../shared/types/measures";

async function render(status: string, t = germanT) {
  const chip = await loadSfc("app/components/app/MeasureStatusChip.vue", {
    globals: {},
    render: true,
  });
  const seen: { tone?: unknown; class?: unknown } = {};
  const tree = mount(
    chip,
    () => ({ status }),
    (app) => {
      (
        app as never as {
          config: { globalProperties: Record<string, unknown> };
        }
      ).config.globalProperties.$t = t;
      (
        app as never as { component: (n: string, c: unknown) => void }
      ).component(
        "RhChip",
        vue.defineComponent({
          props: ["tone"],
          setup:
            (props, { slots, attrs }) =>
            () => {
              seen.tone = props.tone;
              seen.class = attrs.class;
              return vue.h("em", (slots.default as () => never)());
            },
        }),
      );
    },
  );
  return { tree, seen };
}

describe("MeasureStatusChip", () => {
  it("says every status in German and English", async () => {
    const de: string[] = [];
    for (const status of MEASURE_STATUSES) {
      const { tree } = await render(status);
      de.push(textOf(tree));
      expect(textOf((await render(status, localeT("en"))).tree)).not.toBe("");
    }
    expect(de).toEqual([
      "Vorgeschlagen",
      "Offen",
      "In Arbeit",
      "Erledigt",
      "Verworfen",
    ]);
  });

  it("colours done green, in progress blue, suggested amber", async () => {
    expect((await render("done")).seen.tone).toBe("ok");
    expect((await render("in_progress")).seen.tone).toBe("blue");
    expect((await render("suggested")).seen.tone).toBe("warn");
    expect((await render("planned")).seen.tone).toBe("neutral");
  });

  it("mutes a dismissed measure", async () => {
    const { seen, tree } = await render("dismissed");
    expect(seen.tone).toBe("neutral");
    expect(seen.class).toBe("opacity-70");
    expect(findAll(tree, (n) => n.tag === "em")).toHaveLength(1);
  });
});
