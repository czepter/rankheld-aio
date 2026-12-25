/* The backlinks page with its real components and composables on plain nodes:
   what each state says, and which requests each click sends. */
import { afterEach, describe, expect, it, vi } from "vitest";

import * as exportComposable from "../composables/useBacklinkExport";
import * as overviewComposable from "../composables/useBacklinkOverview";
import * as tableComposable from "../composables/useBacklinkTable";
import { useMoney } from "../composables/useMoney";
import * as paidAction from "../composables/usePaidAction";
import * as spendComposable from "../composables/useProjectSpend";
import { accountLimitText } from "../utils/account-limit";
import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfc } from "../test/load-sfc";
import { click, findAll, isDisabled, mount, textOf } from "../test/mount";
import type { TestNode } from "../test/mount";
import * as view from "../utils/backlinks-view";
import * as money from "~~/shared/utils/money";
import * as chart from "../utils/rh-chart";
import * as figures from "../../shared/utils/backlink-figures";
import * as flags from "../../shared/utils/backlink-flags";
import * as tableFilters from "../../shared/utils/backlink-table-filters";
import * as tableLimits from "../../shared/utils/backlink-table-limits";
import * as archiveRules from "../../shared/utils/backlink-archive";
import * as foreign from "../../shared/utils/foreign-content";

const BASE = "/api/projects/p/research/backlinks";

const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await sfc.nextTick();
  }
};

/** What `$fetch` throws. */
const refusal = (statusCode: number, data: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

const quote = (maxUsd: number | null, units = 2) => ({
  expectedUsd: maxUsd,
  maxUsd,
  units,
  assumptions: [],
});

const summary = (extra: Record<string, unknown> = {}) => ({
  target: {
    host: "example.org",
    path: "",
    scope: "subdomains",
    display: "example.org",
  },
  figures: {
    backlinks: 3742,
    referringDomains: 288,
    referringPages: 2906,
    brokenBacklinks: 41,
    brokenPages: 9,
    rank: 412,
    backlinksSpamScore: 12,
    targetSpamScore: 3,
  },
  unavailable: [],
  spamFiltered: true,
  hasData: true,
  isOwnDomain: false,
  snapshot: null,
  costUsd: 0.02,
  cached: false,
  fetchedAt: new Date().toISOString(),
  stale: false,
  searchCuid: "s1",
  ...extra,
});

const linkRow = (extra: Record<string, unknown> = {}) => ({
  sourceUrl: "https://blog.example/post",
  sourceUrlCut: false,
  sourceTitle: "<img src=x onerror=alert(1)>",
  sourceDomain: "blog.example",
  sourceDomainKey: "blog.example",
  targetUrl: "https://example.org/fotos",
  targetUrlCut: false,
  anchor: "<b>Jetzt</b>",
  nofollow: true,
  rel: ["nofollow"],
  isNew: true,
  isLost: false,
  isBroken: false,
  linksCount: 3,
  domainLinks: 6,
  linkAuthority: 58,
  sourceDomainRank: 63,
  spamScore: 3,
  linkRank: 1,
  firstSeen: "2026-12-04T10:00:00Z",
  lastSeen: "2026-12-10T10:00:00Z",
  ...extra,
});

const tablePage = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  target: summary().target,
  rows,
  total: rows.length ? 288 : 0,
  page: 1,
  pageSize: 50,
  maxPage: 401,
  spamFiltered: true,
  costUsd: 0.03,
  cached: false,
  fetchedAt: new Date().toISOString(),
  stale: false,
  searchCuid: "s1",
  ...extra,
});

type Call = { url: string; method: string; body?: Record<string, unknown> };
type Answer = (call: Call) => unknown;

const spend = {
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

const DEFAULTS: Record<string, Answer> = {
  "GET /api/projects/p/backlinks/archive": () => ({
    interval: "off",
    scheduledSince: null,
    lastRun: null,
    snapshots: [],
  }),
  "GET /api/projects/p/research/searches": () => ({ searches: [] }),
  [`POST ${BASE}/estimate`]: ({ body }) =>
    body!.kind === "archive"
      ? { ...quote(0.17), seed: quote(0.05), monthly: quote(0.22) }
      : body!.kind === "history"
        ? quote(0.03)
        : quote(0.02),
  [`POST ${BASE}/summary`]: () => summary(),
  [`POST ${BASE}/history`]: () => ({
    target: summary().target,
    points: [],
    includesSubdomains: null,
    hasData: false,
    costUsd: 0.03,
    cached: false,
    fetchedAt: new Date().toISOString(),
    stale: false,
    searchCuid: "s1",
  }),
  [`POST ${BASE}/links`]: () => tablePage([linkRow()]),
};

/* Components of the UI kit, reduced to what a test reads and clicks. */
const slotted = (tag: string) =>
  sfc.defineComponent({
    inheritAttrs: false,
    setup:
      (_props, { slots, attrs }) =>
      () =>
        sfc.h(tag, attrs, slots.default?.()),
  });

const RhButton = sfc.defineComponent({
  props: { disabled: Boolean },
  emits: ["click"],
  setup:
    (props, { slots, emit }) =>
    () =>
      sfc.h(
        "button",
        {
          disabled: props.disabled || undefined,
          onClick: () => emit("click"),
        },
        slots.default?.(),
      ),
});

const choice = sfc.defineComponent({
  props: { modelValue: String, options: Array, label: String },
  emits: ["update:modelValue"],
  setup:
    (props, { emit }) =>
    () =>
      sfc.h(
        "fieldset",
        { "aria-label": props.label },
        (props.options as { value: string; label: string }[] | undefined)?.map(
          (option) =>
            sfc.h(
              "button",
              { onClick: () => emit("update:modelValue", option.value) },
              option.label,
            ),
        ),
      ),
});

const Switch = sfc.defineComponent({
  props: { modelValue: Boolean },
  emits: ["update:modelValue"],
  setup:
    (props, { emit }) =>
    () =>
      sfc.h(
        "button",
        { onClick: () => emit("update:modelValue", !props.modelValue) },
        "switch",
      ),
});

const tabsKey = Symbol("tabs");
const Tabs = sfc.defineComponent({
  props: { modelValue: String },
  emits: ["update:modelValue"],
  setup(_props, { slots, emit }) {
    sfc.provide(tabsKey, (value: string) => emit("update:modelValue", value));
    return () => slots.default?.();
  },
});
const TabsTrigger = sfc.defineComponent({
  props: { value: String },
  setup(props, { slots }) {
    const pick = sfc.inject<(value: string) => void>(tabsKey)!;
    return () =>
      sfc.h("button", { onClick: () => pick(props.value!) }, slots.default?.());
  },
});

const DropdownMenuItem = sfc.defineComponent({
  emits: ["select"],
  setup:
    (_props, { slots, emit }) =>
    () =>
      sfc.h("button", { onClick: () => emit("select") }, slots.default?.()),
});

const NONE = slotted("span");

afterEach(() => vi.unstubAllGlobals());

async function setup(
  options: {
    answers?: Record<string, Answer>;
    query?: Record<string, string>;
    admin?: boolean;
    spend?: Record<string, unknown>;
  } = {},
) {
  const calls: Call[] = [];
  const answers = { ...DEFAULTS, ...options.answers };
  const answer = async (url: string, init: Partial<Call> = {}) => {
    const call = { url, method: init.method ?? "GET", body: init.body };
    calls.push(call);
    const handler = answers[`${call.method} ${url}`];
    if (!handler) throw new Error(`unexpected ${call.method} ${url}`);
    return handler(call);
  };
  const $fetch = Object.assign(answer, {
    raw: async (url: string, init: Partial<Call>) => ({
      _data: await answer(url, init),
      headers: new Headers(),
    }),
  });

  const route = sfc.reactive({
    params: { project: "p" },
    query: { ...options.query } as Record<string, string | undefined>,
  });
  const i18n = () => ({ t: germanT, locale: sfc.ref("de") });
  const globals = {
    useI18n: i18n,
    useRoute: () => route,
    useRouter: () => ({
      replace: async ({ query }: { query: Record<string, string> }) => {
        route.query = JSON.parse(JSON.stringify(query));
      },
    }),
    useLocalePath: () => (path: string) => path,
    useAuth: () => ({ isAdmin: sfc.ref(options.admin ?? true) }),
    /* Only an admin's limit button reads it; the binding limit is unknown. */
    useProjectSpend: () => ({ data: sfc.ref(null) }),
    useHead: () => {},
    definePageMeta: () => {},
    useMoney,
    accountLimitText,
    $fetch,
  };
  for (const [name, value] of Object.entries(globals)) {
    vi.stubGlobal(name, value);
  }
  /* `v-model` on the text field asks who owns it before it writes the value. */
  vi.stubGlobal("Document", vi.fn());
  vi.stubGlobal("ShadowRoot", vi.fn());
  const spendData = sfc.ref({ ...spend, ...options.spend });
  vi.stubGlobal("useAsyncData", () => ({
    data: spendData,
    refresh: async () => {},
  }));

  /* The composables are written against "vue"; the components render with the
     CommonJS build. Both must be one instance to react to each other. */
  const modules: Record<string, unknown> = {
    "@vueuse/core": {
      useElementSize: () => ({ width: sfc.ref(520), height: sfc.ref(0) }),
    },
    "~/utils/backlinks-view": view,
    "~~/shared/utils/money": money,
    "~/utils/rh-chart": chart,
    /* Teams switched off: everything is allowed. */
    "~/composables/useProjectCapabilities": {
      useProjectCapabilities: () => ({ can: () => true }),
    },
    "~/composables/useBacklinkExport": exportComposable,
    "~/composables/useBacklinkOverview": overviewComposable,
    "~/composables/useBacklinkTable": tableComposable,
    "~/composables/usePaidAction": paidAction,
    "~/composables/useProjectSpend": spendComposable,
    "~/composables/useProjectData": {
      useProjectData: async () => ({
        project: sfc.ref({ domain: "example.org" }),
      }),
    },
    "~/components/ui/tabs": { Tabs, TabsList: slotted("nav"), TabsTrigger },
    "~/components/ui/sheet": {
      Sheet: slotted("div"),
      SheetContent: slotted("aside"),
      SheetTitle: slotted("h2"),
    },
    "~/components/ui/dropdown-menu": {
      DropdownMenu: slotted("div"),
      DropdownMenuContent: slotted("menu"),
      DropdownMenuItem,
      DropdownMenuSeparator: NONE,
      DropdownMenuTrigger: slotted("div"),
    },
    "~~/shared/utils/backlink-figures": figures,
    "~~/shared/utils/backlink-flags": flags,
    "~~/shared/utils/backlink-table-filters": tableFilters,
    "~~/shared/utils/backlink-table-limits": tableLimits,
    "~~/shared/utils/backlink-archive": archiveRules,
    "~~/shared/utils/foreign-content": foreign,
  };
  const load = (path: string) =>
    loadSfc(path, { modules, globals, render: true });

  const names = [
    "HeadCard",
    "Figures",
    "GrowthCard",
    "NewLostCard",
    "ArchiveCard",
    "RecentSearches",
    "LoadCard",
    "TableView",
    "TableFooter",
    "ExportMenu",
    "LinksRows",
    "DomainsRows",
    "PagesRows",
    "SortHeader",
    "Flags",
    "DomainPanel",
  ];
  const components: Record<string, unknown> = {
    ResearchExternalUrl: await load("app/components/research/ExternalUrl.vue"),
    AppPaidActionConfirm: await load(
      "app/components/app/PaidActionConfirm.vue",
    ),
    AppAiVisibilityLimitHelp: await load(
      "app/components/app/AiVisibilityLimitHelp.vue",
    ),
  };
  for (const name of names) {
    components[`ResearchBacklink${name}`] = await load(
      `app/components/research/Backlink${name}.vue`,
    );
  }
  const Page = await load("app/pages/project/[project]/research/backlinks.vue");

  const Wrapper = sfc.defineComponent({
    setup: () => () =>
      sfc.h(sfc.Suspense, null, { default: () => sfc.h(Page) }),
  });
  const root = mount(
    Wrapper,
    () => ({}),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      for (const [name, component] of Object.entries(components)) {
        app.component(name, component as never);
      }
      app.component("RhButton", RhButton);
      app.component("RhSegmented", choice);
      app.component("AppFilterSelect", choice);
      app.component("Switch", Switch);
      for (const name of [
        "RhCard",
        "RhChip",
        "RhPageHeader",
        "RhPager",
        "RhLineChart",
        "RhSegToggle",
        "NuxtLink",
        "Select",
        "SelectTrigger",
        "SelectValue",
        "SelectContent",
        "SelectItem",
        "Icon",
      ]) {
        app.component(name, slotted("div"));
      }
    },
  );
  await settle();

  return {
    root,
    calls,
    route,
    text: () => textOf(root),
    posts: (suffix: string) =>
      calls.filter(
        (call) => call.method === "POST" && call.url === `${BASE}/${suffix}`,
      ),
    async press(label: string) {
      click(root, label);
      await settle();
    },
    /* "Suchen" is also the form's button, so the bar's one is found by role. */
    async confirm() {
      const button = findAll(
        root,
        (node) => node.props["data-paid-confirm-button"] !== undefined,
      )[0]!;
      expect(textOf(button)).toBeTruthy();
      (button.props.onClick as () => void)();
      await settle();
      return textOf(button);
    },
    async search() {
      const form = findAll(root, (node) => node.tag === "form")[0]!;
      (form.props.onSubmit as (event: unknown) => void)({
        preventDefault: () => {},
      });
      await settle();
    },
  };
}

const buttons = (root: TestNode, label: string) =>
  findAll(root, (node) => node.tag === "button").filter(
    (node) => textOf(node) === label,
  );

/* `ref` and friends of the composables come from the ES build of Vue. */
vi.mock("vue", async () => {
  const { createRequire } = await import("node:module");
  return createRequire(import.meta.url)("vue");
});

describe("backlinks page", () => {
  it("asks the provider for nothing when it opens", async () => {
    const page = await setup();
    expect(page.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET /api/projects/p/backlinks/archive",
      "GET /api/projects/p/research/searches",
      `POST ${BASE}/estimate`,
      `POST ${BASE}/estimate`,
    ]);
    /* The two are the free monthly prices of the recording card. */
    expect(page.posts("estimate").map((c) => c.body!.kind)).toEqual([
      "archive",
      "archive",
    ]);
    expect(page.text()).toContain("Übersicht Links Verweisende Domains");
  });

  it("prices figures and history together and buys each under its own ceiling", async () => {
    const page = await setup();
    await page.search();

    expect(page.text()).toContain("Suche bestätigen Kennzahlen und Verlauf");
    expect(page.posts("summary")).toHaveLength(0);
    await page.press("Für 0,05 $ suchen");

    expect(page.posts("summary")[0]!.body).toEqual({
      target: "example.org",
      scope: "subdomains",
      includeSpam: false,
      maxCostUsd: 0.02,
    });
    expect(page.posts("history")[0]!.body).toEqual({
      target: "example.org",
      scope: "subdomains",
      maxCostUsd: 0.03,
    });
    expect(page.text()).toContain("Ohne Spam-Links ab Score 40");
    expect(page.text()).toContain("3.742");
    expect(page.text()).toContain("Für diese Domain gibt es keinen Verlauf.");
    expect(page.text()).toContain("Gerade geladen · 0,05 $");
  });

  it("sends no amounts and names none when they are hidden", async () => {
    const page = await setup({
      answers: {
        [`POST ${BASE}/estimate`]: () => ({
          ...quote(null, 2),
          seed: quote(null),
          monthly: quote(null, 4),
        }),
        [`POST ${BASE}/summary`]: () => summary({ costUsd: null }),
      },
    });
    await page.search();
    expect(await page.confirm()).toBe("Suchen");

    expect(page.posts("summary")[0]!.body).not.toHaveProperty("maxCostUsd");
    expect(page.text()).toContain("3.742");
    expect(page.text()).not.toContain("$ ");
  });

  it("keeps the figures when only the history fails", async () => {
    const page = await setup({
      answers: {
        [`POST ${BASE}/history`]: () => {
          throw refusal(502, { code: "provider_timeout" });
        },
      },
    });
    await page.search();
    await page.press("Für 0,05 $ suchen");

    expect(page.text()).toContain("3.742");
    expect(page.text()).toContain("Der Anbieter hat nicht geantwortet.");
  });

  it("says plainly that the provider has not activated backlinks", async () => {
    const page = await setup({
      answers: {
        [`POST ${BASE}/summary`]: () => {
          throw refusal(503, { code: "backlinks_not_activated" });
        },
      },
    });
    await page.search();
    await page.press("Für 0,05 $ suchen");

    expect(page.text()).toContain(
      "Der Datenanbieter hat Backlink-Daten für dieses Konto nicht freigeschaltet. Dafür wurde nichts berechnet.",
    );
    expect(buttons(page.root, "Erneut versuchen")).toHaveLength(1);
  });

  it("shows the gate and blocks the search while backlinks are off", async () => {
    const off = {
      "GET /api/projects/p/backlinks/archive": () => {
        throw refusal(503, { code: "backlinks_not_enabled" });
      },
    };
    const admin = await setup({ answers: off });
    expect(admin.text()).toContain("Backlink-Daten sind nicht freigeschaltet");
    expect(admin.text()).toContain("Zur Einstellung");
    const search = findAll(admin.root, (n) => n.props.type === "submit")[0]!;
    expect(isDisabled(search)).toBe(true);
    vi.unstubAllGlobals();

    const user = await setup({ answers: off, admin: false });
    expect(user.text()).toContain("Bitte an die Administration wenden.");
    expect(user.text()).not.toContain("Zur Einstellung");
  });

  it("sends a reached limit to the project's cost page", async () => {
    const page = await setup({
      spend: { state: "reached", scope: "project", monthSpentUsd: 15 },
    });

    expect(page.text()).toContain("Limit ansehen");
    const link = findAll(
      page.root,
      (n) => n.props.to === "/project/p/settings/costs",
    )[0];
    expect(link && textOf(link)).toBe("Limit ansehen");
  });

  it("blocks and says why while the account budget is used up", async () => {
    const page = await setup({
      spend: { accountFreeUsedUp: { resumesOn: "2027-01-01" } },
    });

    expect(page.text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(page.text()).toContain("wieder ab 01.01.2027.");
    const search = findAll(page.root, (n) => n.props.type === "submit")[0]!;
    expect(isDisabled(search)).toBe(true);
  });

  /* RANKH-133: Backlinks shows its own note, with whom to ask for a limit that
     never ends by waiting. The archive card on the same page adds none. */
  describe("when the account's cap stops a paid load", () => {
    const ASK = "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.";
    const REACHED = {
      state: "reached",
      scope: "account_month",
      limitEndsOn: null,
      accountTooSmall: false,
    };
    const times = (text: string, sentence: string) =>
      text.split(sentence).length - 1;

    it("a cap too low says so once, with whom to ask", async () => {
      const page = await setup({
        admin: false,
        spend: { ...REACHED, accountTooSmall: true },
      });

      expect(times(page.text(), "Das Ausgabenlimit reicht nicht.")).toBe(1);
      expect(times(page.text(), ASK)).toBe(1);
      expect(page.text()).not.toMatch(/Pausiere|verbraucht/);
    });

    it("a used up cap that never ends says used up, then whom to ask, not to pause", async () => {
      const page = await setup({ admin: false, spend: REACHED });

      expect(
        times(page.text(), "Das Monatsbudget des Kontos ist verbraucht."),
      ).toBe(1);
      expect(times(page.text(), ASK)).toBe(1);
      expect(page.text()).not.toMatch(/Pausiere|Weiter ab/);
    });

    it("a used up cap that ends on a day names it and asks nobody", async () => {
      const page = await setup({
        admin: false,
        spend: { ...REACHED, limitEndsOn: "2027-01-01" },
      });

      expect(page.text()).toContain("Weiter ab 01.01.2027.");
      expect(page.text()).not.toContain(ASK);
    });

    it("keeps the advice to pause where it frees budget", async () => {
      const page = await setup({
        admin: false,
        spend: { accountFreeUsedUp: { resumesOn: null } },
      });

      expect(page.text()).toContain("Pausiere Keywords");
      expect(page.text()).not.toContain(ASK);
    });

    it("offers an admin the way to change the limit", async () => {
      const page = await setup({
        admin: true,
        spend: { ...REACHED, accountTooSmall: true },
      });

      expect(page.text()).toContain("Ausgabenlimit ändern");
      expect(page.text()).not.toContain(ASK);
    });
  });

  it("loads a table only on a click and shows foreign text as text", async () => {
    const page = await setup({ query: { tab: "links" } });
    expect(page.posts("links")).toHaveLength(0);

    await page.press("Laden");
    expect(page.text()).toContain("Erste 50 Zeilen laden");
    await page.press("Für 0,02 $ laden");

    expect(page.posts("links")[0]!.body).toEqual({
      target: "example.org",
      scope: "subdomains",
      includeSpam: false,
      page: 1,
      pageSize: 50,
      sort: { key: "firstSeen", dir: "desc" },
      mode: "one_per_domain",
      maxCostUsd: 0.02,
    });
    expect(page.text()).toContain("<b>Jetzt</b>");
    expect(page.text()).toContain("<img src=x onerror=alert(1)>");
    expect(findAll(page.root, (n) => n.tag === "img")).toHaveLength(0);
    expect(findAll(page.root, (n) => n.tag === "b")).toHaveLength(0);
    expect(page.text()).toContain("mehrfach ×3");
    expect(page.text()).toContain("Alle 6 Links dieser Domain");
    expect(page.text()).toContain("von 288 Domains");

    const link = findAll(page.root, (n) => n.tag === "a" && !!n.props.href)[0]!;
    expect(link.props.href).toBe("https://blog.example/post");
    expect(link.props.rel).toBe("noopener noreferrer nofollow");
  });

  it("prices the next page and the spam switch before loading them", async () => {
    const page = await setup({ query: { tab: "links" } });
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");

    await page.press("2");
    expect(page.text()).toContain("Seite 2 laden");
    expect(page.posts("links")).toHaveLength(1);
    await page.press("Für 0,02 $ laden");
    expect(page.posts("links")[1]!.body!.page).toBe(2);

    await page.press("switch");
    expect(page.route.query.spam).toBe("all");
    expect(page.text()).toContain("Mit Spam-Links neu laden");
    await page.press("Für 0,02 $ laden");
    expect(page.posts("links")[2]!.body).toMatchObject({
      includeSpam: true,
      page: 1,
    });
  });

  it("opens the links of one domain as their own request over the page", async () => {
    const page = await setup({ query: { tab: "links" } });
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");

    await page.press("Alle 6 Links dieser Domain");
    expect(page.text()).toContain("Alle 6 Links dieser Domain laden");
    await page.press("Für 0,02 $ laden");

    expect(page.posts("links")[1]!.body).toMatchObject({
      sourceDomain: "blog.example",
      mode: "all",
    });
    expect(page.text()).toContain("„<b>Jetzt</b>“");
    expect(page.text()).toContain("In der Tabelle filtern");
  });

  it("says when a selection has no links", async () => {
    const page = await setup({
      query: { tab: "links" },
      answers: { [`POST ${BASE}/links`]: () => tablePage([]) },
    });
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");

    expect(page.text()).toContain("Keine Links für diese Auswahl");
    expect(page.text()).toContain("Spam-Links einblenden");
  });

  it("exports the loaded pages for free and all rows behind a price", async () => {
    vi.stubGlobal("URL", URL);
    const click = vi.fn();
    const file = () => new Blob(["a"]);
    const page = await setup({
      query: { tab: "links" },
      answers: {
        [`POST ${BASE}/estimate`]: ({ body }) =>
          body!.kind === "load_all"
            ? { ...quote(null, 4), rows: 288 }
            : quote(0.02),
        [`POST ${BASE}/tables/export`]: ({ body }) => {
          if (body!.load === "all" && !body!.confirmed) {
            throw refusal(400, { code: "confirm_required" });
          }
          return file();
        },
      },
    });
    vi.stubGlobal("document", {
      activeElement: null,
      createElement: () => ({ click }),
    });
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => {};
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");

    await page.press(
      "Geladene Zeilen exportieren 50 von 288 Zeilen, kostenlos",
    );
    expect(page.posts("tables/export")[0]!.body).toMatchObject({
      table: "links",
      load: "loaded",
      pages: [1],
      format: "csv",
      locale: "de",
    });

    await page.press("Alle 288 Zeilen laden und exportieren");
    expect(page.text()).toContain("Alle 288 Zeilen laden");
    await page.press("Laden");
    const all = page.posts("tables/export").slice(1);
    expect(all.map((call) => call.body!.confirmed)).toEqual([true]);
    expect(all[0]!.body).toMatchObject({ load: "all", rows: 288 });
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("reopens a paid search from the list without paying", async () => {
    const page = await setup({
      answers: {
        "GET /api/projects/p/research/searches": () => ({
          searches: [
            {
              cuid: "s1",
              params: {
                target: {
                  host: "rival.example",
                  path: "",
                  scope: "domain",
                },
                includeSpam: true,
              },
              lastRunAt: "2026-12-08T09:00:00Z",
            },
          ],
        }),
        [`POST ${BASE}/reopen`]: () => ({
          target: summary().target,
          summary: summary({
            costUsd: 0,
            cached: true,
            stale: true,
            fetchedAt: "2026-12-08T09:00:00Z",
          }),
          history: null,
          missing: [{ part: "history", code: "expired" }],
          costUsd: 0,
        }),
      },
    });
    await page.press("rival.example Domain 08.12.2026");

    expect(page.posts("reopen")[0]!.body).toEqual({
      target: "rival.example",
      scope: "domain",
      includeSpam: true,
    });
    expect(page.route.query.spam).toBe("all");
    expect(page.text()).toContain("Geladen am 08.12.2026");
    expect(page.text()).toContain("Neu abrufen");
    expect(page.text()).toContain("Der Verlauf ist nicht mehr gespeichert.");
    expect(page.posts("summary")).toHaveLength(0);
  });

  it("records the own history only after its price was confirmed", async () => {
    let interval = "off";
    const page = await setup({
      answers: {
        "GET /api/projects/p/backlinks/archive": () => ({
          interval,
          scheduledSince: null,
          lastRun: null,
          snapshots: [],
        }),
        "PUT /api/projects/p/backlinks/archive": ({ body }) => {
          interval = body!.interval as string;
          return { interval };
        },
      },
    });
    expect(page.text()).toContain("etwa 0,22 $ im Monat");

    await page.press("Einschalten");
    expect(page.text()).toContain(
      "Einmal 0,05 $ für die Monatswerte des letzten Jahres, danach etwa 0,22 $ im Monat.",
    );
    const puts = () => page.calls.filter((call) => call.method === "PUT");
    expect(puts()).toHaveLength(0);
    await page.press("Für 0,05 $ einschalten, dann etwa 0,22 $ im Monat");
    expect(puts()[0]!.body).toEqual({ interval: "weekly", maxCostUsd: 0.17 });

    await page.press("Ausschalten");
    expect(puts()[1]!.body).toEqual({ interval: "off" });
  });

  it("charts the history and reads every month for free", async () => {
    const point = (month: string) => ({
      month,
      date: `${month}-28`,
      backlinks: 3000,
      referringDomains: 200,
      newBacklinks: 120,
      lostBacklinks: 40,
      newReferringDomains: 12,
      lostReferringDomains: 3,
    });
    const history = (months: string[]) => ({
      target: summary().target,
      points: months.map(point),
      includesSubdomains: null,
      hasData: true,
      costUsd: 0.03,
      cached: false,
      fetchedAt: new Date().toISOString(),
      stale: false,
      searchCuid: "s1",
    });
    const page = await setup({
      answers: {
        [`POST ${BASE}/history`]: () => history(["2026-10", "2026-11"]),
        [`POST ${BASE}/reopen`]: () => ({
          target: summary().target,
          summary: summary({ costUsd: 0 }),
          history: history(["2020-03", "2026-10", "2026-11"]),
          missing: [],
          costUsd: 0,
        }),
      },
    });
    await page.search();
    await page.press("Für 0,05 $ suchen");

    expect(page.text()).toContain("Neu gegen verloren Pro Monat");
    expect(page.text()).toContain("Beide Diagramme zeigen alle Links.");
    await page.press("Gesamter Zeitraum");

    expect(page.posts("reopen")[0]!.body).toMatchObject({ fullHistory: true });
    expect(
      findAll(
        page.root,
        (n) => n.tag === "path" && n.props.fill === "var(--orange)",
      ),
    ).not.toHaveLength(0);
    /* The amount paid for this search stays in the head. */
    expect(page.text()).toContain("Gerade geladen · 0,05 $");
  });

  it("goes from a referring domain and from a top page to their links", async () => {
    const page = await setup({
      query: { tab: "referring_domains" },
      answers: {
        [`POST ${BASE}/referring-domains`]: () =>
          tablePage([
            {
              domain: "uni.example",
              domainKey: "uni.example",
              backlinks: 6,
              referringPages: 4,
              rank: 63,
              spamScore: 3,
              firstSeen: "2026-06-12T00:00:00Z",
              brokenBacklinks: 0,
              brokenPages: 0,
            },
          ]),
        [`POST ${BASE}/pages`]: () =>
          tablePage(
            [
              {
                url: "https://example.org/alt",
                urlCut: false,
                providerStatus: 404,
                backlinks: 12,
                referringDomains: 4,
                rank: 20,
                brokenBacklinks: 12,
                firstSeen: null,
              },
            ],
            { isOwnDomain: true },
          ),
      },
    });
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");
    /* The tab has the same word; the row's button comes after it. */
    const row = buttons(page.root, "Links").at(-1)!;
    (row.props.onClick as () => void)();
    await settle();
    expect(page.text()).toContain("6 Links auf 4 Seiten");
    await page.press("Für 0,02 $ laden");
    expect(page.posts("links")[0]!.body).toMatchObject({
      sourceRootDomain: "uni.example",
    });

    await page.press("Top-Seiten");
    await page.press("Laden");
    await page.press("Für 0,02 $ laden");
    expect(page.text()).toContain("/alt");
    expect(page.text()).toContain("Defekte Seiten als Liste exportieren");
    (buttons(page.root, "Links").at(-1)!.props.onClick as () => void)();
    await settle();

    expect(page.route.query.tab).toBe("links");
    expect(page.posts("estimate").at(-1)!.body).toMatchObject({
      kind: "links",
      target: "https://example.org/alt",
      scope: "url",
    });
  });
});
