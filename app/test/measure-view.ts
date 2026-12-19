/* Test-only: compiles the components of "Meine Maßnahmen" with their real
   helpers and plain stand-ins for the UI kit. */
import type { App, Component } from "vue";

import type { MeasureDto } from "~~/shared/types/measures";

import { loadSfc, vue } from "./load-sfc";
import { germanT } from "./locale-t";
import { uiKit } from "./ui-kit";

export const measure = (
  over: Partial<MeasureDto> & { id: string },
): MeasureDto => ({
  title: over.id,
  description: "",
  status: "planned",
  priority: null,
  keywords: [],
  pages: [],
  createdAt: "2026-12-14T09:00:00.000Z",
  updatedAt: "2026-12-14T09:00:00.000Z",
  doneOn: null,
  evidence: null,
  effect: null,
  ...over,
});

const real = {
  "~/utils/rh-chart": () => import("../utils/rh-chart"),
  "~/utils/measures": () => import("../utils/measures"),
  "~/utils/measure-detail": () => import("../utils/measure-detail"),
  "~/utils/measure-tiles": () => import("../utils/measure-tiles"),
  "~~/shared/utils/detail-format": () =>
    import("~~/shared/utils/detail-format"),
  "~~/shared/utils/page-comparison-columns": () =>
    import("~~/shared/utils/page-comparison-columns"),
  "~~/shared/utils/page-comparison-gaps": () =>
    import("~~/shared/utils/page-comparison-gaps"),
  "~/utils/prototype-format": () => import("../utils/prototype-format"),
  "~~/shared/utils/rh-delta": () => import("~~/shared/utils/rh-delta"),
  "~/utils/overview-notes": () => import("../utils/overview-notes"),
  "~~/shared/types/measures": () => import("../../shared/types/measures"),
} as const;

/** Compiles a component of app/components/app, handing in what it imports. */
export async function loadMeasureSfc(
  file: string,
  globals: Record<string, unknown> = {},
) {
  const modules: Record<string, unknown> = {};
  for (const [name, load] of Object.entries(real)) modules[name] = await load();
  return loadSfc(`app/components/${file}`, {
    modules,
    render: true,
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      onBeforeUnmount: vue.onBeforeUnmount,
      useI18n: () => ({
        t: germanT,
        te: (key: string) => germanT(key) !== key,
        locale: vue.ref("de"),
      }),
      useLocalePath: () => (path: string) => path,
      ...globals,
    },
  });
}

/**
 * The kit, with the real chips, segments and tick where a test reads them.
 * Compiling is asynchronous, so it is done here and the result is a plain
 * function for `mount`'s setup.
 */
export async function measureKit() {
  const compiled: [string, Component][] = [];
  for (const [name, file] of [
    ["RhChip", "rh/RhChip.vue"],
    ["RhSegmented", "rh/RhSegmented.vue"],
    ["AppMeasureTick", "app/MeasureTick.vue"],
    ["AppMeasureStatusChip", "app/MeasureStatusChip.vue"],
  ] as const) {
    compiled.push([
      name,
      (await loadSfc(`app/components/${file}`, {
        render: true,
        globals: { useI18n: () => ({ t: germanT }) },
      })) as Component,
    ]);
  }
  const pass = (tag: string) =>
    vue.defineComponent({
      setup:
        (_props, { slots }) =>
        () =>
          vue.h(tag, slots.default?.()),
    });
  return (app: Pick<App, "component" | "config">) => {
    uiKit(app);
    for (const name of [
      "Select",
      "SelectContent",
      "SelectItem",
      "SelectValue",
      "SelectTrigger",
    ]) {
      app.component(name, pass("div"));
    }
    app.component(
      "Input",
      vue.defineComponent({
        inheritAttrs: false,
        setup:
          (_props, { attrs }) =>
          () =>
            vue.h("input", attrs),
      }),
    );
    for (const [name, component] of compiled) app.component(name, component);
  };
}

/**
 * Loads the helpers and compiles the shared parts once. The first test of a
 * file would otherwise pay for it and can run into the default time limit
 * while the whole suite is running; call it from a `beforeAll`.
 */
export const warmMeasureView = async () => {
  await Promise.all([loadMeasureSfc("app/MeasureList.vue"), measureKit()]);
};
