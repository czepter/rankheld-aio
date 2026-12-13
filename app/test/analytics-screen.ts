/* Test-only: mounts an analytics screen on plain objects with the Nuxt auto
   imports stood in, so a test can read it and click it. */
import { vi } from "vitest";
import type * as VueTypes from "vue";

import * as analyticsUi from "../utils/analytics-ui";
import * as rhDelta from "../utils/rh-delta";
import { loadSfc, vue } from "./load-sfc";
import { germanT } from "./locale-t";

type Node = {
  tag: string;
  text: string;
  value: string;
  checked: boolean;
  props: Record<string, unknown>;
  children: Node[];
  parent: Node | null;
  addEventListener: () => void;
  focus: () => void;
};

const node = (tag: string, text = ""): Node => ({
  tag,
  text,
  value: "",
  checked: false,
  props: {},
  children: [],
  parent: null,
  addEventListener: () => {},
  focus: () => {},
});

const remove = (child: Node) => {
  const siblings = child.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
};

const { createApp } = vue.createRenderer<Node, Node>({
  createElement: (tag) => node(tag),
  createText: (text) => node("#text", text),
  createComment: () => node("#comment"),
  setText: (target, text) => {
    target.text = text;
  },
  setElementText: (target, text) => {
    target.children = [{ ...node("#text", text), parent: target }];
  },
  insert: (child, parent, anchor) => {
    remove(child);
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
    child.parent = parent;
  },
  remove,
  patchProp: (element, key, _previous, value) => {
    element.props[key] = value;
  },
  parentNode: (target) => target.parent,
  nextSibling: (target) =>
    target.parent?.children[target.parent.children.indexOf(target) + 1] ?? null,
});

const all = (from: Node, match: (n: Node) => boolean): Node[] => [
  ...(match(from) ? [from] : []),
  ...from.children.flatMap((child) => all(child, match)),
];

const textOf = (from: Node): string => {
  const raw = (target: Node): string =>
    target.tag === "#comment"
      ? ""
      : target.text + target.children.map(raw).join("");
  return raw(from).replace(/\s+/g, " ").trim();
};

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
  }: {
    fetch: Fetch;
    props?: Record<string, unknown>;
    query?: Record<string, string>;
    /** Names of child components that only need to show up. */
    children?: string[];
  },
) {
  const $fetch = vi.fn(fetch);
  const component = await loadSfc(path, {
    render: true,
    modules: {
      "~/utils/analytics-ui": analyticsUi,
      "~/utils/rh-delta": rhDelta,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      onMounted: vue.onMounted,
      onBeforeUnmount: vue.onBeforeUnmount,
      definePageMeta: () => {},
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useRoute: () => ({ params: { project: "p1" }, query }),
      useRouter: () => ({ replace: vi.fn() }),
      useLocalePath: () => (to: string) => to,
      useRequestHeaders: () => ({}),
      useAsyncData: async (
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
            error.value = failure;
          }
        };
        if (options.watch) vue.watch(options.watch, () => void refresh());
        await refresh();
        return { data, error, pending: vue.ref(false), refresh };
      },
      $fetch,
    },
  });

  const root = node("root");
  const app = createApp({
    render: () =>
      vue.h(vue.Suspense, null, {
        default: () => vue.h(component as never, props),
      }),
  });
  for (const [name, stand] of Object.entries(COMPONENTS)) {
    app.component(name, stand);
  }
  for (const name of children) app.component(name, stub(`x-${name}`));
  app.mount(root);
  await flush();

  const buttons = () => all(root, (n) => n.tag === "button");
  return {
    fetch: $fetch,
    text: () => textOf(root),
    has: (tag: string) => all(root, (n) => n.tag === tag).length > 0,
    button: (label: string) => buttons().find((n) => textOf(n) === label),
    /** The words of the link to this route. */
    link(to: string) {
      const found = all(root, (n) => n.tag === "a" && n.props.to === to)[0];
      return found && textOf(found);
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
      const field = all(root, (n) => n.tag === tag)[at];
      (field!.props["onUpdate:modelValue"] as (v: string) => void)(value);
      await flush();
    },
    async submit() {
      const form = all(root, (n) => n.tag === "form")[0]!;
      (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({
        preventDefault: () => {},
      });
      await flush();
    },
  };
}
