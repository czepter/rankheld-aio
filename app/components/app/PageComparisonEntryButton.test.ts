/* The button on the keyword page: the probe decides between opening the picker
   and going to the comparison page. */
import { describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { click, findAll, mount, settle } from "../../test/mount";

async function setup(probe: () => unknown) {
  const $fetch = vi.fn(async () => probe());
  const navigateTo = vi.fn();
  const component = await loadSfc(
    "app/components/app/PageComparisonEntryButton.vue",
    {
      globals: {
        $fetch,
        navigateTo,
        ref: vue.ref,
        computed: vue.computed,
        onMounted: (fn: () => void) => void fn(),
        useI18n: () => ({ t: germanT }),
        useLocalePath: () => (path: string) => `/de${path}`,
        useRequestHeaders: () => ({}),
      },
      render: true,
    },
  );
  const picker = vue.defineComponent({
    props: ["open", "projectId", "trackedId"],
    emits: ["started", "running", "update:open"],
    setup: (props: { open: boolean }, { emit }) => {
      picker.emit = emit;
      return () => vue.h("aside", { "data-open": props.open });
    },
  }) as ReturnType<typeof vue.defineComponent> & {
    emit?: (...a: unknown[]) => void;
  };
  const root = mount(
    component,
    () => ({ projectId: "p1", trackedId: "k1" }),
    (app) => {
      app.component("RhButton", {
        setup:
          (_p: unknown, { slots }: { slots: { default?: () => unknown } }) =>
          () =>
            vue.h("button", {}, slots.default?.() as never),
      });
      app.component("AppPageComparisonPicker", picker);
    },
  );
  await settle();
  const isOpen = () =>
    findAll(root, (n) => n.tag === "aside")[0]!.props["data-open"];
  return { root, $fetch, navigateTo, picker, isOpen };
}

describe("PageComparisonEntryButton", () => {
  it("asks for the newest analysis only", async () => {
    const view = await setup(() => ({ items: [] }));

    expect(view.$fetch).toHaveBeenCalledWith(
      "/api/projects/p1/tracked-keywords/k1/page-comparisons",
      expect.objectContaining({ query: { limit: 1 } }),
    );
  });

  it("goes to the comparison page when there is an analysis", async () => {
    const view = await setup(() => ({ items: [{ id: "c1" }] }));
    click(view.root, "Seiten vergleichen");
    await settle();

    expect(view.navigateTo).toHaveBeenCalledWith(
      "/de/project/p1/serp-tracking/rankings/k1/page-comparison",
    );
    expect(view.isOpen()).toBe(false);
  });

  it("opens the picker when there is none", async () => {
    const view = await setup(() => ({ items: [] }));
    click(view.root, "Seiten vergleichen");
    await settle();

    expect(view.navigateTo).not.toHaveBeenCalled();
    expect(view.isOpen()).toBe(true);
  });

  it("goes to the comparison page when the probe failed", async () => {
    const view = await setup(() => {
      throw new Error("down");
    });
    click(view.root, "Seiten vergleichen");
    await settle();

    expect(view.isOpen()).toBe(false);
    expect(view.navigateTo).toHaveBeenCalledWith(
      "/de/project/p1/serp-tracking/rankings/k1/page-comparison",
    );
  });

  it("waits for a probe that is still running before it decides", async () => {
    let answer!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    const view = await setup(() => pending);
    click(view.root, "Seiten vergleichen");
    await settle();
    expect(view.isOpen()).toBe(false);
    expect(view.navigateTo).not.toHaveBeenCalled();

    answer({ items: [{ id: "c1" }] });
    await settle();
    expect(view.isOpen()).toBe(false);
    expect(view.navigateTo).toHaveBeenCalledWith(
      "/de/project/p1/serp-tracking/rankings/k1/page-comparison",
    );
  });

  it("opens the new analysis after the picker started one", async () => {
    const view = await setup(() => ({ items: [] }));
    click(view.root, "Seiten vergleichen");
    await settle();
    view.picker.emit?.("started", { id: "neu" });
    await settle();

    expect(view.navigateTo).toHaveBeenCalledWith(
      "/de/project/p1/serp-tracking/rankings/k1/page-comparison?analysis=neu",
    );
  });
});
