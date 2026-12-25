/* Test-only: mounts a research page or dialog on stubbed Nuxt auto-imports and a
   `$fetch` the test answers, with the real confirm bar and `usePaidAction`. */
import { vi } from "vitest";
import * as vue from "vue";

import * as accountLimit from "../utils/account-limit";
import * as gscPeriod from "../utils/gsc-period";
import * as researchKeywords from "../utils/research-keywords";
import * as researchUi from "../utils/research-ui";
import * as savedList from "../utils/saved-keywords-list";
import * as money from "~~/shared/utils/money";
import * as accountTracking from "../utils/account-tracking";
import * as serpFrequency from "../../shared/utils/serp-fetch-frequency";
import * as savedShared from "../../shared/utils/saved-keywords";
import * as researchTypes from "../../shared/types/keyword-research";
import { useMoney } from "../composables/useMoney";
import * as priceFacts from "../composables/usePriceFacts";
import * as researchHistory from "../composables/useResearchHistory";
import * as researchMarket from "../composables/useResearchMarket";
import { usePaidAction } from "../composables/usePaidAction";
import { useSerpPreviewRun } from "../composables/useSerpPreviewRun";
import { germanT } from "./locale-t";
import { loadSfc } from "./load-sfc";
import { click, findAll, mount, textOf, type TestNode } from "./mount";

export const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

export type Call = { url: string; method: string; body?: unknown };
/** The answer of one request; throw to refuse it. */
export type Answer = (call: Call) => unknown;

export const PROJECT = "p";
export const BASE = `/api/projects/${PROJECT}`;

export const SPEND = {
  state: "ok",
  scope: null,
  month: "2026-12",
  limitEndsOn: null,
  monthSpentUsd: 1,
  monthLimitUsd: 15,
  adhocCeilingPercent: 90,
  features: [],
  skips: [],
};

/* A component whose attributes and listeners end up on its one element. */
const element = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

const button = element("button");

const STUBS: Record<string, unknown> = {
  RhButton: button,
  RhCard: vue.defineComponent({
    props: { title: { type: String, default: "" } },
    setup:
      (props, { slots }) =>
      () =>
        vue.h("div", [props.title, slots.default?.()]),
  }),
  RhChip: element("span"),
  RhPageHeader: vue.defineComponent({
    props: { title: { type: String, default: "" } },
    setup:
      (props, { slots }) =>
      () =>
        vue.h("header", [props.title, slots.actions?.()]),
  }),
  Dialog: vue.defineComponent({
    props: { open: Boolean },
    setup:
      (props, { slots }) =>
      () =>
        props.open ? vue.h("dialog", slots.default?.()) : null,
  }),
  Icon: { render: () => null },
};

export async function mountPage(
  path: string,
  answer: Answer,
  {
    query = {},
    props = {},
    spend = {},
    admin = false,
  }: {
    query?: Record<string, string>;
    /** For a dialog mounted on its own. */
    props?: Record<string, unknown>;
    /** Changes to what the project's spend route answers. */
    spend?: Record<string, unknown>;
    /** An admin gets the button to change a limit, everyone else the sentence. */
    admin?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const route = vue.reactive({ params: { project: PROJECT }, query });

  const $fetch = vi.fn(
    async (
      url: string,
      options: { method?: string; body?: unknown; query?: unknown } = {},
    ) => {
      if (url === `${BASE}/spend`) return { ...SPEND, ...spend };
      const call = { url, method: options.method ?? "GET", body: options.body };
      calls.push(call);
      return answer(call);
    },
  );

  function useAsyncData(
    _key: string,
    handler: () => Promise<unknown>,
    options: { default?: () => unknown; watch?: vue.WatchSource[] } = {},
  ) {
    const data = vue.ref(options.default?.());
    const status = vue.ref("pending");
    const refresh = async () => {
      try {
        data.value = await handler();
        status.value = "success";
      } catch {
        status.value = "error";
      }
    };
    if (options.watch) vue.watch(options.watch, refresh);
    const result = { data, status, refresh };
    /* Awaitable like Nuxt's, and readable without awaiting. */
    return Object.assign(
      refresh().then(() => result),
      result,
    );
  }

  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  const globals = {
    definePageMeta: () => {},
    useRoute: () => route,
    useRouter: () => ({
      replace: async (to: { query: Record<string, string> }) => {
        route.query = to.query;
      },
    }),
    useI18n: i18n,
    useLocalePath: () => (to: string) => to,
    useRequestHeaders: () => ({}),
    useAuth: () => ({ isAdmin: vue.ref(admin) }),
    /* Only an admin's limit button reads it; the binding limit is unknown. */
    useProjectSpend: () => ({ data: vue.ref(null) }),
    useAsyncData,
    useMoney,
    accountLimitText: accountLimit.accountLimitText,
    useAccountTracking: () => ({ data: vue.ref(null) }),
    useMarketNames: () => ({
      place: (code: number) => `Ort ${code}`,
      market: (code: number) => `Ort ${code} · Deutsch`,
      language: () => "Deutsch",
      isCountry: () => false,
    }),
    $fetch,
  };
  for (const name of ["useI18n", "useAsyncData", "$fetch"] as const) {
    vi.stubGlobal(name, globals[name]);
  }

  const bar = await loadSfc("app/components/app/PaidActionConfirm.vue", {
    modules: { "~~/shared/utils/money": money },
    globals,
    render: true,
  });
  const help = await loadSfc("app/components/app/AiVisibilityLimitHelp.vue", {
    globals,
    render: true,
  });
  const notice = await loadSfc("app/components/research/Notice.vue", {
    globals,
    render: true,
  });
  const page = await loadSfc(path, {
    modules: {
      "~/components/app/PaidActionConfirm.vue": { default: bar },
      "~/composables/useMoney": { useMoney },
      "~/composables/usePriceFacts": priceFacts,
      "~/composables/useResearchHistory": researchHistory,
      "~/composables/useResearchMarket": researchMarket,
      "~/utils/gsc-period": gscPeriod,
      "~/utils/account-limit": accountLimit,
      "~/composables/usePaidAction": { usePaidAction },
      /* Teams switched off: everything is allowed. */
      "~/composables/useProjectCapabilities": {
        useProjectCapabilities: () => ({ can: () => true }),
      },
      "~/composables/useProjectEvents": {
        useProjectEvents: () => ({ events: vue.ref([]) }),
      },
      "~/utils/account-tracking": accountTracking,
      "~~/shared/utils/serp-fetch-frequency": serpFrequency,
      "~/utils/research-keywords": researchKeywords,
      "~/utils/research-ui": researchUi,
      "~/utils/saved-keywords-list": savedList,
      "~~/shared/utils/saved-keywords": savedShared,
      "~~/shared/types/keyword-research": researchTypes,
      "~/composables/useSerpPreviewRun": { useSerpPreviewRun },
    },
    globals,
    render: true,
  });

  const host = {
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(page, props) }),
  };
  let mounted: { unmount: () => void } | undefined;
  const root = mount(
    host,
    () => ({}),
    (app) => {
      mounted = app;
      app.config.globalProperties.$t = germanT as never;
      app.config.warnHandler = () => {};
      for (const [name, stub] of Object.entries(STUBS)) {
        app.component(name, stub as never);
      }
      app.component("AppAiVisibilityLimitHelp", help as never);
      app.component("ResearchNotice", notice as never);
    },
  );
  await settle();

  const all = (test: (node: TestNode) => boolean) => findAll(root, test);
  return {
    root,
    unmount: () => mounted!.unmount(),
    calls,
    route,
    all,
    text: () => textOf(root),
    /** Elements carrying a `data-…` marker. */
    marked: (name: string) => all((node) => name in node.props),
    async press(label: string) {
      click(root, label);
      await settle();
    },
    async fire(node: TestNode, event: string, payload?: unknown) {
      (node.props[event] as (value?: unknown) => void)(payload);
      await settle();
    },
  };
}
