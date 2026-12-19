/*
 * Saving rules on the three group pages. The editor opens with whatever the
 * page has loaded: closed or reopened before the reload has answered, it shows
 * the old rules, and saving those writes them back. Each page's real script
 * runs here, against a reload the test holds back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as groupDetail from "../utils/group-detail-model";
import * as ruleRows from "../utils/rule-rows";
import { serpGroupRuleTree } from "../utils/serp-group-rule-tree";
import { useRuleDrawer } from "../composables/useRuleDrawer";
import * as bingSection from "../utils/bing-section";
import * as rhChart from "../utils/rh-chart";
import * as groupSource from "../utils/group-source-view";
import * as performanceMerge from "../utils/search-performance-merge";
import * as performanceList from "../utils/search-performance-list";
import { loadSfc, vue } from "../test/load-sfc";

type Ref<T> = { value: T };
type PageState = {
  drawerOpen: Ref<boolean>;
  submitting: Ref<boolean>;
  formError: Ref<string | null>;
  openForm: () => void;
  saveGroup: (payload: {
    name: string;
    rules: Array<{ mode: string; term: string }>;
  }) => Promise<unknown>;
  /* What the drawer's form gets as `initial`. */
  group?: Ref<{ ruleTree: Array<{ term: string }> } | null>;
  ruleTree?: Ref<Array<{ term: string }> | null>;
};

type Server = {
  term: string;
  failWrite: boolean;
  failReload: boolean;
};

const group = (server: Server) => ({
  id: "g",
  name: "Gruppe",
  rules: [],
  ruleTree: [{ kind: "rule", id: "r", mode: "contains", term: server.term }],
});

const PAGES = [
  {
    name: "keyword group page",
    file: "app/pages/project/[project]/search-console/groups/[groupId].vue",
    get: (url: string, server: Server) =>
      url.includes("/queries") ? { queries: [] } : { group: group(server) },
    editorTerm: (state: PageState) =>
      state.group!.value?.ruleTree[0]?.term ?? null,
  },
  {
    name: "SERP group page",
    file: "app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue",
    get: (url: string, server: Server) =>
      url.endsWith("/tracked-keyword-groups")
        ? {
            groups: [
              {
                id: "g",
                name: "Gruppe",
                rules: [{ mode: "contains", term: server.term }],
              },
            ],
          }
        : { id: "g", name: "Gruppe", keywords: [] },
    editorTerm: (state: PageState) => state.ruleTree!.value?.[0]?.term ?? null,
  },
  {
    name: "page group page",
    file: "app/pages/project/[project]/onpage/pages/groups/[groupId].vue",
    get: (url: string, server: Server) =>
      url.includes("/page-groups/") ? { group: group(server) } : { pages: [] },
    editorTerm: (state: PageState) =>
      state.group!.value?.ruleTree[0]?.term ?? null,
  },
];

/* Imports the scripts only need once something renders. */
const unused = Object.fromEntries(
  [
    "~/utils/detail-format",
    "~/utils/detail-trend",
    "~/utils/keyword-detail-model",
    "~/utils/kpi-select",
    "~/utils/project-page-paths",
    "~/utils/prototype-format",
    "~/utils/query-label",
    "~/utils/serp-group-summary",
    "~~/shared/utils/project-keyword-query-paths",
  ].map((path) => [path, {}]),
);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function openPage(page: (typeof PAGES)[number]) {
  const server: Server = { term: "alt", failWrite: false, failReload: false };
  const held: Array<() => void> = [];
  let reloads = 0;

  /* As Nuxt's: the old data stays while a reload runs, a failed one drops it,
     and `refresh` settles either way. */
  const useAsyncData = (_key: unknown, load: () => unknown) => {
    const data = vue.shallowRef<unknown>(load());
    const error = vue.shallowRef<unknown>(undefined);
    const status = vue.ref("success");
    const refresh = async () => {
      reloads += 1;
      status.value = "pending";
      await new Promise<void>((resolve) => held.push(resolve));
      error.value = server.failReload ? { statusCode: 500 } : undefined;
      data.value = server.failReload ? undefined : load();
      status.value = server.failReload ? "error" : "success";
    };
    return { data, error, status, refresh };
  };

  /* A read answers at once, so the page's first load needs no await. */
  const $fetch = (
    url: string,
    options?: { method?: string; body?: { rules: Array<{ term: string }> } },
  ) => {
    if (!options?.method) return page.get(url, server);
    if (server.failWrite) return Promise.reject(new Error("write failed"));
    server.term = options.body!.rules[0]!.term;
    return Promise.resolve({});
  };

  const component = (await loadSfc(page.file, {
    modules: {
      ...unused,
      /* The scripts await at the top level, which Vue only allows inside a
         mounted component. */
      vue: {
        ...vue,
        withAsyncContext: (run: () => unknown) => [run(), () => {}],
      },
      "~/utils/group-detail-model": groupDetail,
      "~/utils/bing-section": bingSection,
      "~/utils/rh-chart": rhChart,
      "~/utils/group-source-view": groupSource,
      "~/utils/search-performance-merge": performanceMerge,
      "~/utils/search-performance-list": performanceList,
      "~/utils/rule-rows": ruleRows,
      "~/utils/serp-group-rule-tree": { serpGroupRuleTree },
      "~/utils/project-performance-filters": {
        normalizeProjectPerformanceFilters: () => ({}),
        projectPerformanceFiltersToQuery: () => ({}),
      },
    },
    globals: {
      computed: vue.computed,
      ref: vue.ref,
      definePageMeta: () => {},
      navigateTo: () => {},
      useAsyncData,
      useDetailNotes: () => ({}),
      useHead: () => {},
      useI18n: () => ({ t: (key: string) => key }),
      useLocalePath: () => (path: string) => path,
      useRequestHeaders: () => ({}),
      useRoute: () => ({
        params: { project: "p", groupId: "g" },
        query: {},
        path: "/",
      }),
      useRuleDrawer,
      /* Without a Bing site: the page as it was. */
      useSearchPerformanceSource: () => ({
        source: vue.ref("google"),
        available: vue.ref(false),
        includeGoogle: vue.ref(true),
        includeBing: vue.ref(false),
        needsReconnect: vue.ref(false),
        status: vue.ref(null),
      }),
      $fetch,
    },
  })) as unknown as {
    setup: (props: object, context: object) => Promise<PageState>;
  };
  const state = await component.setup({}, { expose: () => {} });

  return {
    server,
    state,
    editorTerm: () => page.editorTerm(state),
    reloads: () => reloads,
    answerReloads: async () => {
      while (held.length > 0) held.shift()!();
      await flush();
    },
    save: () =>
      state.saveGroup({
        name: "Gruppe",
        rules: [{ mode: "contains", term: "neu" }],
      }),
  };
}

beforeEach(() => {
  /* The composable relies on Nuxt's auto-imports. */
  vi.stubGlobal("ref", vue.ref);
  vi.stubGlobal("computed", vue.computed);
});
afterEach(() => vi.unstubAllGlobals());

describe.each(PAGES)("saving rules on the $name", (page) => {
  it("keeps the editor up until the saved rules have loaded", async () => {
    const view = await openPage(page);
    view.state.openForm();

    const saving = view.save();
    await flush();
    expect(view.server.term).toBe("neu");
    expect(view.editorTerm()).toBe("alt");
    expect(view.state.drawerOpen.value).toBe(true);

    /* Escape, the X and "Abbrechen" all set this. */
    view.state.drawerOpen.value = false;
    expect(view.state.drawerOpen.value).toBe(true);

    await view.answerReloads();
    await saving;
    expect(view.state.drawerOpen.value).toBe(false);
    expect(view.state.submitting.value).toBe(false);

    view.state.openForm();
    expect(view.state.drawerOpen.value).toBe(true);
    expect(view.editorTerm()).toBe("neu");
  });

  it("stays open with the error when the save fails, and can be closed", async () => {
    const view = await openPage(page);
    view.server.failWrite = true;
    view.state.openForm();

    await view.save();

    expect(view.state.drawerOpen.value).toBe(true);
    expect(view.state.formError.value).not.toBeNull();
    expect(view.reloads()).toBe(0);

    view.state.drawerOpen.value = false;
    expect(view.state.drawerOpen.value).toBe(false);
  });

  it("leaves no old rules to edit when the reload fails", async () => {
    const view = await openPage(page);
    view.server.failReload = true;
    view.state.openForm();

    const saving = view.save();
    await flush();
    await view.answerReloads();
    await saving;

    expect(view.state.drawerOpen.value).toBe(false);
    expect(view.editorTerm()).toBeNull();
  });
});
