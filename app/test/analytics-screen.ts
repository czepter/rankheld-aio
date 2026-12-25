/* Test-only: mounts an analytics screen (`mount.ts`) with the Nuxt auto
   imports and the shared components stood in, so a test can read and click it. */
import { vi } from "vitest";
import type * as VueTypes from "vue";

import * as analyticsUi from "../utils/analytics-ui";
import * as oauthLocale from "~~/shared/utils/oauth-locale";
import * as rhDelta from "~~/shared/utils/rh-delta";
import { loadSfc, vue } from "./load-sfc";
import { germanT } from "./locale-t";
import { findAll, mount, textOf } from "./mount";

/* A stand-in for a shared component: its texts and slots, its events. */
const stub = (tag: string, show: string[] = []) =>
  vue.defineComponent({
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      return () => {
        const texts = show.flatMap((name) => {
          const value = attrs[name] ?? attrs[camel(name)];
          return value === undefined ? [] : [` ${value} `];
        });
        return vue.h(tag, attrs, [
          ...texts,
          ...Object.values(slots).map((slot) => slot?.()),
        ]);
      };
    },
  });
const camel = (name: string) =>
  name.replace(/-(\w)/g, (_all, letter: string) => letter.toUpperCase());

const Facts = vue.defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup: (props) => () =>
    vue.h(
      "dl",
      (props.items as Array<{ key: string; label: string; value: string }>).map(
        (item) => vue.h("div", `${item.label}: ${item.value} `),
      ),
    ),
});

/* `AppCapabilityGate` as someone without the right sees it: only what stands
   in for the locked control. */
export const LockedGate = vue.defineComponent({
  inheritAttrs: false,
  setup:
    (_props, { slots }) =>
    () =>
      slots.locked?.(),
});

const Dialog = vue.defineComponent({
  props: { open: Boolean },
  setup:
    (props, { slots }) =>
    () =>
      props.open ? vue.h("dialog", slots.default?.()) : null,
});

const COMPONENTS = {
  RhCard: stub("section", ["title", "subtitle"]),
  RhChip: stub("span"),
  RhKpi: stub("div", ["label", "value", "unit", "change"]),
  RhKpiStrip: stub("dl"),
  RhRowList: stub("section", ["title"]),
  RhPageHeader: stub("header", ["title", "description"]),
  RhSegmented: stub("div-segmented"),
  RhLineChart: stub("figure", ["summary"]),
  RhPager: stub("nav", ["range-text"]),
  RhFacts: Facts,
  Button: stub("button"),
  Input: stub("x-input"),
  Switch: stub("x-switch"),
  Select: stub("x-select"),
  SelectContent: stub("div"),
  SelectItem: stub("div"),
  SelectTrigger: stub("div"),
  SelectValue: stub("div"),
  Dialog,
  DialogContent: stub("div"),
  DialogDescription: stub("p"),
  DialogFooter: stub("div"),
  DialogHeader: stub("div"),
  DialogTitle: stub("h2"),
  Icon: stub("i"),
  NuxtLink: stub("a"),
};

export const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vue.nextTick();
};

/** A failed `$fetch`, as the error handling of the screens reads it. */
export const apiFailure = (
  statusCode: number,
  data: Record<string, unknown> = {},
) => Object.assign(new Error("failed"), { statusCode, data: { data } });

export type Fetch = (
  url: string,
  options?: { method?: string; body?: unknown; query?: unknown },
) => Promise<unknown>;

export async function mountScreen(
  path: string,
  {
    fetch,
    props = {},
    query = {},
    children = [],
    components = {},
    modules = {},
    access = { visible: true, canConnect: true, connected: true },
  }: {
    fetch: Fetch;
    props?: Record<string, unknown>;
    query?: Record<string, string>;
    /** Names of child components that only need to show up. */
    children?: string[];
    /** Stand-ins of the test's own, by component name. */
    components?: Record<string, VueTypes.Component>;
    /** Further modules the screen imports, by the path it names. */
    modules?: Record<string, unknown>;
    /** What the project list says about analytics. */
    access?: { visible: boolean; canConnect: boolean; connected: boolean };
  },
) {
  const $fetch = vi.fn(fetch);
  const navigateTo = vi.fn();
  const refreshNuxtData = vi.fn(async () => {});
  const component = await loadSfc(path, {
    render: true,
    modules: {
      "~/utils/analytics-ui": analyticsUi,
      "~~/shared/utils/rh-delta": rhDelta,
      "~~/shared/utils/oauth-locale": oauthLocale,
      "~/composables/useProjectData": { PROJECTS_DATA_KEY: "projects" },
      ...modules,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      shallowRef: vue.shallowRef,
      onMounted: vue.onMounted,
      onBeforeUnmount: vue.onBeforeUnmount,
      definePageMeta: () => {},
      navigateTo,
      refreshNuxtData,
      useAnalyticsAccess: () => ({
        ready: Promise.resolve(),
        visible: vue.computed(() => access.visible),
        canConnect: vue.computed(() => access.canConnect),
        connected: vue.computed(() => access.connected),
      }),
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useRoute: () => ({ params: { project: "p1" }, query }),
      useRouter: () => ({ replace: vi.fn() }),
      useLocalePath: () => (to: string) => to,
      useRequestHeaders: () => ({}),
      useAsyncData: (
        _key: string,
        handler: () => Promise<unknown>,
        options: { watch?: Array<VueTypes.Ref<unknown>> } = {},
      ) => {
        const data = vue.ref<unknown>(null);
        const error = vue.ref<unknown>(null);
        const refresh = async () => {
          try {
            data.value = await handler();
            error.value = null;
          } catch (failure) {
            /* Like Nuxt: a failed load also empties the data. */
            data.value = null;
            error.value = failure;
          }
        };
        if (options.watch) vue.watch(options.watch, () => void refresh());
        /* Like Nuxt: the state is readable at once, and awaiting waits. */
        const state = { data, error, pending: vue.ref(false), refresh };
        return Object.assign(
          refresh().then(() => state),
          state,
        );
      },
      $fetch,
    },
  });

  const host = {
    render: () =>
      vue.h(vue.Suspense, null, {
        default: () => vue.h(component as never, props),
      }),
  };
  const root = mount(
    host,
    () => ({}),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      for (const [name, stand] of Object.entries(COMPONENTS)) {
        app.component(name, stand);
      }
      for (const name of children) app.component(name, stub(`x-${name}`));
      for (const [name, stand] of Object.entries(components)) {
        app.component(name, stand as never);
      }
    },
  );
  await flush();

  const buttons = () => findAll(root, (n) => n.tag === "button");
  return {
    fetch: $fetch,
    navigateTo,
    refreshNuxtData,
    text: () => textOf(root),
    has: (tag: string) => findAll(root, (n) => n.tag === tag).length > 0,
    button: (label: string) => buttons().find((n) => textOf(n) === label),
    /** The words of the link to this route. */
    link(to: string) {
      const found = findAll(root, (n) => n.tag === "a" && n.props.to === to)[0];
      return found && textOf(found);
    },
    /** Fires an event of the first element with this tag. */
    emit(tag: string, event: string) {
      (findAll(root, (n) => n.tag === tag)[0]!.props[event] as () => void)();
    },
    async click(label: string) {
      const found = buttons().find((n) => textOf(n) === label);
      if (!found) throw new Error(`No button "${label}" in: ${textOf(root)}`);
      const handler = found.props.onClick as (() => void) | undefined;
      if (handler) handler();
      await flush();
    },
    /** Sets the value of the n-th stubbed field through its v-model. */
    async fill(tag: string, at: number, value: string) {
      const field = findAll(root, (n) => n.tag === tag)[at];
      (field!.props["onUpdate:modelValue"] as (v: string) => void)(value);
      await flush();
    },
    async submit() {
      const form = findAll(root, (n) => n.tag === "form")[0]!;
      (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({
        preventDefault: () => {},
      });
      await flush();
    },
  };
}
