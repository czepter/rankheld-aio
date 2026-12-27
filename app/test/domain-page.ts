/* Test-only: mounts the domain, competitor and gap pages with the real child
   components that carry behaviour, and a `$fetch` the test answers. Other
   components render their default slot. */
import { vi } from "vitest";
import * as runtime from "vue";

import * as money from "../composables/useMoney";
import * as domainTable from "../composables/useDomainTable";
import * as paid from "../composables/usePaidAction";
import * as priceFacts from "../composables/usePriceFacts";
import * as spend from "../composables/useProjectSpend";
import * as history from "../composables/useResearchHistory";
import * as market from "../composables/useResearchMarket";
import { accountLimitText } from "../utils/account-limit";
import * as downloadFile from "../utils/download-file";
import * as lockedReason from "../utils/locked-reason";
import * as moneyUtil from "~~/shared/utils/money";
import * as format from "../utils/prototype-format";
import * as researchDomain from "../utils/research-domain";
import * as researchUi from "../utils/research-ui";
import * as blocklist from "../../shared/utils/aggregator-domain-blocklist";
import * as competitorRules from "../../shared/utils/competitor-research";
import * as domainKeywordsExport from "../../shared/exports/domain-keywords";
import * as domainPagesExport from "../../shared/exports/domain-pages";
import * as gapExport from "../../shared/exports/keyword-gap";
import * as gapRules from "../../shared/utils/keyword-gap";
import * as domainFilters from "../../shared/utils/domain-research-filters";
import * as domainPrices from "../../shared/utils/domain-research-prices";
import * as domainRows from "../../shared/utils/domain-research-rows";
import * as tableExport from "../../shared/utils/table-export";
import * as target from "../../shared/utils/research-target";
import * as competitorTypes from "../../shared/types/competitor-research";
import * as domainTypes from "../../shared/types/domain-research";
import { englishT, germanT } from "./locale-t";
import { loadSfc, vue } from "./load-sfc";
import { findAll, mount, textOf, type TestNode } from "./mount";

/* The DOM directives of `v-model` need a real element; a test calls the
   element's `onUpdate:modelValue` instead. */
const testVue = {
  ...vue,
  vModelText: {},
  vModelCheckbox: {},
  vModelDynamic: {},
};

const modules = {
  vue: testVue,
  "~/composables/useMoney": money,
  "~/composables/useDomainTable": domainTable,
  "~/composables/usePaidAction": paid,
  "~/composables/usePriceFacts": priceFacts,
  "~/composables/useProjectSpend": spend,
  "~/composables/useResearchHistory": history,
  "~/composables/useResearchMarket": market,
  "~/components/ui/switch": { Switch: "Switch" },
  "~/utils/download-file": downloadFile,
  "~/utils/locked-reason": lockedReason,
  /* Teams switched off: everything is allowed. */
  "~/composables/useProjectCapabilities": {
    useProjectCapabilities: () => ({ can: () => true }),
  },
  "~~/shared/utils/money": moneyUtil,
  "~/utils/prototype-format": format,
  "~/utils/research-domain": researchDomain,
  "~/utils/research-ui": researchUi,
  "~~/shared/utils/aggregator-domain-blocklist": blocklist,
  "~~/shared/utils/competitor-research": competitorRules,
  "~~/shared/exports/domain-keywords": domainKeywordsExport,
  "~~/shared/exports/domain-pages": domainPagesExport,
  "~~/shared/exports/keyword-gap": gapExport,
  "~~/shared/utils/keyword-gap": gapRules,
  "~~/shared/utils/domain-research-filters": domainFilters,
  "~~/shared/utils/domain-research-prices": domainPrices,
  "~~/shared/utils/domain-research-rows": domainRows,
  "~~/shared/utils/table-export": tableExport,
  "~~/shared/utils/research-target": target,
  "~~/shared/types/competitor-research": competitorTypes,
  "~~/shared/types/domain-research": domainTypes,
};

const CHILDREN: Record<string, string> = {
  AppAiVisibilityLimitHelp: "app/components/app/AiVisibilityLimitHelp.vue",
  AppPaidActionConfirm: "app/components/app/PaidActionConfirm.vue",
  RhPageHeader: "app/components/rh/RhPageHeader.vue",
  RhCard: "app/components/rh/RhCard.vue",
  RhMeter: "app/components/rh/RhMeter.vue",
  ResearchCompetitorForm: "app/components/research/CompetitorForm.vue",
  ResearchCompetitorTable: "app/components/research/CompetitorTable.vue",
  ResearchDifficulty: "app/components/research/Difficulty.vue",
  ResearchDomainKeywords: "app/components/research/DomainKeywords.vue",
  ResearchDomainPages: "app/components/research/DomainPages.vue",
  ResearchDomainTableFooter: "app/components/research/DomainTableFooter.vue",
  ResearchExportMenu: "app/components/research/ExportMenu.vue",
  ResearchGapTable: "app/components/research/GapTable.vue",
  ResearchKeywordTags: "app/components/research/KeywordTags.vue",
  ResearchNotice: "app/components/research/Notice.vue",
  ResearchPager: "app/components/research/Pager.vue",
  ResearchSelectionBar: "app/components/research/SelectionBar.vue",
  ResearchSortHeader: "app/components/research/SortHeader.vue",
  ResearchStatePanel: "app/components/research/StatePanel.vue",
  ResearchTableSkeleton: "app/components/research/TableSkeleton.vue",
};

export type Call = {
  url: string;
  method: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

/** What `$fetch` throws. */
export const refusal = (statusCode: number, data: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

export const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

/** What the project's spend route answers unless a test changes it. */
export const SPEND = {
  state: "ok",
  scope: null,
  month: "2026-12",
  limitEndsOn: null,
  monthSpentUsd: 3,
  monthLimitUsd: 15,
  adhocCeilingPercent: 90,
  features: [],
  skips: [],
};

const mounted: { unmount: () => void }[] = [];

/* A page waits a moment before it asks for a price; a page left mounted would
   ask during the next test. */
export function cleanupPages() {
  for (const app of mounted.splice(0)) app.unmount();
  vi.unstubAllGlobals();
}

/**
 * `answer` returns what a request gets; `undefined` falls back to what every
 * page asks for on load (history, market, spend).
 */
export async function mountPage(
  page: "domain" | "competitors" | "keyword-gap",
  answer: (call: Call) => unknown,
  query: Record<string, string> = {},
  /** Who reads it: an admin gets the button, everyone else the sentence. */
  {
    admin = false,
    locale = "de",
  }: { admin?: boolean; locale?: "de" | "en" } = {},
) {
  const translate = locale === "en" ? englishT : germanT;
  const calls: Call[] = [];
  const fetch = async (url: string, options: Partial<Call> = {}) => {
    const call = { method: "GET", ...options, url };
    calls.push(call);
    const own = await answer(call);
    if (own !== undefined) return own;
    if (url.endsWith("/research/searches")) {
      return { searches: [], providerConfigured: true };
    }
    if (url.endsWith("/serp-defaults")) {
      return { defaultSerpLocationCode: 2276, defaultSerpLanguageCode: "de" };
    }
    if (url === "/api/dataforseo/locations/countries") {
      return {
        countries: [
          {
            locationCode: 2276,
            locationName: "Germany",
            countryIsoCode: "DE",
          },
        ],
      };
    }
    if (url.endsWith("/spend")) return SPEND;
    if (url === "/api/projects") {
      return { projects: [{ id: "p1", domain: "https://own.example/" }] };
    }
    if (url.endsWith("/tracked-keywords")) return { keywords: [] };
    if (url.endsWith("/saved-keywords")) return { items: [], total: 0 };
    if (url.endsWith("/competitors")) return { competitors: [] };
    return {};
  };

  vi.stubGlobal("computed", runtime.computed);
  vi.stubGlobal("ref", runtime.ref);
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("definePageMeta", () => {});
  vi.stubGlobal("useI18n", () => ({ t: translate, locale: vue.ref(locale) }));
  vi.stubGlobal("useRoute", () => ({ params: { project: "p1" }, query }));
  vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
  vi.stubGlobal("useLocalePath", () => (path: string) => path);
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal("useProjectSpend", spend.useProjectSpend);
  vi.stubGlobal("useAuth", () => ({ isAdmin: vue.ref(admin) }));
  vi.stubGlobal("accountLimitText", accountLimitText);
  vi.stubGlobal(
    "useAsyncData",
    (_key: unknown, handler: () => Promise<unknown>) => {
      const data = vue.ref<unknown>(null);
      const refresh = async () => {
        data.value = await handler();
      };
      void refresh();
      return { data, refresh, status: vue.ref("success") };
    },
  );

  const load = (path: string) => loadSfc(path, { modules, render: true });
  const component = await load(
    `app/pages/project/[project]/research/${page}.vue`,
  );
  const children = await Promise.all(
    Object.entries(CHILDREN).map(
      async ([name, path]) => [name, await load(path)] as const,
    ),
  );
  const root = mount(
    component,
    () => ({}),
    (app) => {
      mounted.push(app);
      app.config.warnHandler = () => {};
      app.config.globalProperties.$t = translate as never;
      for (const [name, child] of children) app.component(name, child);
    },
  );
  await settle();

  const byAttribute = (name: string) =>
    findAll(root, (node) => node.props[name] !== undefined);
  const one = (name: string) => {
    const [node] = byAttribute(name);
    if (!node) throw new Error(`No [${name}] in: ${textOf(root)}`);
    return node;
  };
  /** Writes into a `v-model`: a field's text or a switch's state. */
  const type = async (node: TestNode, value: string | boolean) => {
    (node.props["onUpdate:modelValue"] as (value: unknown) => void)(value);
    await settle();
  };
  const press = async (node: TestNode) => {
    (node.props.onClick as () => void)();
    await settle();
  };
  const change = async (node: TestNode) => {
    (node.props.onChange as (event: object) => void)({ target: node });
    await settle();
  };
  const submit = async () => {
    const [form] = findAll(root, (node) => node.tag === "form");
    (form!.props.onSubmit as (event: object) => void)({
      preventDefault: () => {},
    });
    await settle();
  };
  /** The body of the last POST to a route ending like this. */
  const sent = (suffix: string) =>
    calls.filter((c) => c.method === "POST" && c.url.endsWith(suffix)).at(-1)
      ?.body;

  return {
    root,
    calls,
    text: () => textOf(root),
    byAttribute,
    one,
    type,
    press,
    change,
    submit,
    sent,
  };
}
