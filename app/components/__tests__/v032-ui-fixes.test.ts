import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue as sfcVue } from "~/test/load-sfc";
import { findAll, mount, settle, textOf, vModelText } from "~/test/mount";
import * as money from "~~/shared/utils/money";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as oauthLocale from "~~/shared/utils/oauth-locale";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as domainFilters from "~~/shared/utils/domain-research-filters";
import * as domainPrices from "~~/shared/utils/domain-research-prices";
import * as researchTarget from "~~/shared/utils/research-target";
import * as domainKeywordsExport from "~~/shared/exports/domain-keywords";
import * as domainPagesExport from "~~/shared/exports/domain-pages";
import * as tableExport from "~~/shared/utils/table-export";
import * as auditModel from "~/utils/audit-model";
import * as auditResults from "~/utils/audit-results";
import * as domainTableComposable from "~/composables/useDomainTable";
import * as lockedReason from "~/utils/locked-reason";
import * as projectSyncsState from "~/utils/project-syncs-state";
import * as prototypeFormat from "~/utils/prototype-format";
import * as researchDomain from "~/utils/research-domain";
import * as researchUi from "~/utils/research-ui";
import * as sectionState from "~/utils/section-state";

const VUE_GLOBALS = {
  ref: sfcVue.ref,
  computed: sfcVue.computed,
  reactive: sfcVue.reactive,
  watch: sfcVue.watch,
  nextTick: sfcVue.nextTick,
  onMounted: sfcVue.onMounted,
  onBeforeUnmount: sfcVue.onBeforeUnmount,
};

const passThrough = (tag?: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots, attrs }) =>
      () =>
        tag ? sfcVue.h(tag, attrs, slots.default?.()) : slots.default?.(),
  });

function mountAsyncPage(
  component: unknown,
  setup?: Parameters<typeof mount>[2],
) {
  const Wrapper = sfcVue.defineComponent({
    render: () =>
      sfcVue.h(sfcVue.Suspense, null, {
        default: () => sfcVue.h(component as never),
      }),
  });
  return mount(
    Wrapper,
    () => ({}),
    (app) => {
      app.config.globalProperties.$t = (k: string) => k;
      setup?.(app);
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function loadDomainPage() {
  const makePaidActionStub = () =>
    sfcVue.reactive({
      phase: "closed",
      estimate: null,
      error: null,
      limit: null,
      warning: null,
      blocked: null,
      priceChange: null,
      open: vi.fn(async () => {}),
      confirm: vi.fn(async () => {}),
      cancel: vi.fn(),
    });

  return loadSfc("app/pages/project/[project]/research/domain.vue", {
    render: true,
    modules: {
      vue: { ...sfcVue, vModelText },
      "~/composables/useDomainTable": domainTableComposable,
      "~/composables/usePaidAction": { usePaidAction: makePaidActionStub },
      "~/composables/usePriceFacts": {
        usePriceFacts: () => () => [],
      },
      "~/composables/useResearchHistory": {
        useResearchHistory: () => ({
          providerConfigured: sfcVue.ref(true),
          searches: sfcVue.ref([]),
          loading: sfcVue.ref(false),
          error: sfcVue.ref(null),
          refresh: vi.fn(async () => {}),
          remove: vi.fn(async () => {}),
        }),
      },
      "~/composables/useResearchMarket": {
        useResearchMarket: () => ({
          locationCode: sfcVue.ref(2276),
          languageCode: sfcVue.ref("de"),
          label: sfcVue.ref("Deutschland · Deutsch"),
          defaults: sfcVue.ref({ locationCode: 2276, languageCode: "de" }),
        }),
      },
      "~/composables/useProjectCapabilities": {
        useProjectCapabilities: () => ({
          can: () => true,
        }),
      },
      "~/utils/locked-reason": lockedReason,
      "~/utils/research-domain": researchDomain,
      "~/utils/research-ui": researchUi,
      "~~/shared/utils/domain-research-filters": domainFilters,
      "~~/shared/utils/domain-research-prices": domainPrices,
      "~~/shared/utils/research-target": researchTarget,
      "~~/shared/exports/domain-keywords": domainKeywordsExport,
      "~~/shared/exports/domain-pages": domainPagesExport,
      "~~/shared/utils/table-export": tableExport,
    },
    globals: {
      ...VUE_GLOBALS,
      definePageMeta: () => {},
      useRoute: () => ({
        params: { project: "proj-1" },
        query: { target: "example.com", tab: "keywords" },
      }),
      useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
      useLocalePath: () => (p: string) => p,
      useI18n: () => ({
        t: (key: string) => key,
        locale: sfcVue.ref("de"),
      }),
      $fetch: vi.fn(async (url: string) => {
        if (url.endsWith("/reopen") || url.endsWith("/overview")) {
          return {
            search: {
              cuid: "search-1",
              target: "example.com",
              scope: "domain",
              locationCode: 2276,
              languageCode: "de",
              createdAt: "2026-12-28T10:00:00Z",
            },
            target: {
              host: "example.com",
              display: "example.com",
              scope: "domain",
            },
            hasData: true,
            isOwnDomain: false,
            isCompetitor: false,
            overview: {
              organicKeywords: 100,
              organicTraffic: 5000,
              organicValueUsd: 2500,
            },
            items: [
              {
                keyword: "seo tool",
                rank: 3,
                estimatedTraffic: 420,
                volume: 2400,
                cpc: 1.75,
                difficulty: 42,
                rankingUrl: "https://example.com/seo-tool",
                tracked: false,
                saved: false,
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 50,
            cached: true,
          };
        }
        return {
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 50,
          cached: true,
        };
      }),
    },
  });
}

describe("v0.3.2 UI and responsive fixes (390 px & 1280 px)", () => {
  it("UI-1: DomainKeywords mobile view exposes CPC and sort controls for 'Top-Werte laden'", async () => {
    const Component = await loadSfc(
      "app/components/research/DomainKeywords.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~/utils/prototype-format": prototypeFormat,
          "~/utils/research-ui": researchUi,
        },
        globals: {
          ...VUE_GLOBALS,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
        },
      },
    );

    const emitted: string[] = [];
    const root = mount(
      Component,
      () => ({
        rows: [
          {
            keyword: "seo tool",
            rank: 3,
            estimatedTraffic: 420,
            volume: 2400,
            cpc: 1.75,
            difficulty: 42,
            rankingUrl: "https://example.com/seo-tool",
            tracked: false,
            saved: false,
          },
        ],
        sort: { key: "traffic", dir: "desc" },
        selected: [],
        host: "example.com",
        onSort: (column: string) => emitted.push(column),
      }),
      (app) => {
        app.component("AppCapabilityGate", passThrough());
        app.component("ResearchSortHeader", passThrough("th"));
        app.component("ResearchKeywordTags", passThrough("span"));
        app.component("ResearchDifficulty", passThrough("span"));
        app.component(
          "AppFilterSelect",
          sfcVue.defineComponent({
            props: {
              modelValue: String,
              label: String,
              options: Array,
            },
            emits: ["update:modelValue"],
            setup:
              (props, { emit, attrs }) =>
              () =>
                sfcVue.h("div", {
                  ...attrs,
                  "data-options": JSON.stringify(props.options),
                  onPick: (value: string) => emit("update:modelValue", value),
                }),
          }),
        );
      },
    );

    const mobileList = findAll(
      root,
      (n) => n.props["data-domain-keywords-mobile"] !== undefined,
    )[0];
    expect(mobileList).toBeDefined();

    // CPC must be rendered in the mobile card
    const mobileCpc = findAll(
      mobileList!,
      (n) => n.props["data-mobile-cpc"] !== undefined,
    )[0];
    expect(mobileCpc).toBeDefined();
    expect(textOf(mobileCpc!)).toContain("1,75");

    // Mobile sort selector must allow picking rank/traffic/volume/cpc/difficulty
    const sortSelect = findAll(
      root,
      (n) => n.props["data-domain-keywords-mobile-sort"] !== undefined,
    )[0];
    expect(sortSelect).toBeDefined();
    const options = JSON.parse(
      String(sortSelect!.props["data-options"]),
    ) as Array<{ value: string }>;
    expect(options.map((o) => o.value)).toEqual(
      expect.arrayContaining([
        "rank",
        "traffic",
        "volume",
        "cpc",
        "difficulty",
      ]),
    );

    (sortSelect!.props.onPick as (value: string) => void)("cpc");
    expect(emitted).toEqual(["cpc"]);

    const dirButton = findAll(
      root,
      (n) => n.props["data-domain-keywords-mobile-sort-dir"] !== undefined,
    )[0];
    expect(dirButton).toBeDefined();
    (dirButton!.props.onClick as () => void)();
    expect(emitted).toEqual(["cpc", "traffic"]);
  });

  it("UI-2: DomainPages switches to a non-overflowing mobile card list below sm", async () => {
    const Component = await loadSfc("app/components/research/DomainPages.vue", {
      render: true,
      modules: {
        vue: sfcVue,
        "~/utils/prototype-format": prototypeFormat,
        "~/utils/research-ui": researchUi,
      },
      globals: {
        ...VUE_GLOBALS,
        useI18n: () => ({
          t: (key: string) => key,
          locale: sfcVue.ref("de"),
        }),
      },
    });

    const emitted: string[] = [];
    const root = mount(
      Component,
      () => ({
        rows: [
          {
            url: "https://example.com/very-long-page-slug-for-mobile-layout-test",
            estimatedTraffic: 850,
            keywordCount: 37,
          },
        ],
        sort: { key: "traffic", dir: "desc" },
        host: "example.com",
        onSort: (column: string) => emitted.push(column),
      }),
      (app) => {
        app.component("ResearchSortHeader", passThrough("th"));
        app.component(
          "AppFilterSelect",
          sfcVue.defineComponent({
            props: {
              modelValue: String,
              label: String,
              options: Array,
            },
            emits: ["update:modelValue"],
            setup:
              (props, { emit, attrs }) =>
              () =>
                sfcVue.h("div", {
                  ...attrs,
                  "data-options": JSON.stringify(props.options),
                  onPick: (value: string) => emit("update:modelValue", value),
                }),
          }),
        );
      },
    );

    const desktopTable = findAll(
      root,
      (n) => n.props["data-domain-pages"] !== undefined,
    )[0];
    expect(String(desktopTable?.parent?.props.class ?? "")).toContain("hidden");
    expect(String(desktopTable?.parent?.props.class ?? "")).toContain(
      "sm:block",
    );

    const mobileList = findAll(
      root,
      (n) => n.props["data-domain-pages-mobile"] !== undefined,
    )[0];
    expect(mobileList).toBeDefined();
    expect(textOf(mobileList!)).toContain("37");

    const sortSelect = findAll(
      root,
      (n) => n.props["data-domain-pages-mobile-sort"] !== undefined,
    )[0];
    expect(sortSelect).toBeDefined();
    (sortSelect!.props.onPick as (value: string) => void)("keywordCount");
    expect(emitted).toEqual(["keywordCount"]);
  });

  it("UI-3 & RANKH-207: domain research renders full-width mobile search field and proportional non-clipping scope switcher", async () => {
    const DomainPage = await loadDomainPage();
    const RhSegmented = await loadSfc("app/components/rh/RhSegmented.vue", {
      render: true,
      modules: { vue: sfcVue },
      globals: VUE_GLOBALS,
    });

    const root = mount(
      DomainPage,
      () => ({}),
      (app) => {
        app.component("RhSegmented", RhSegmented);
        app.component("RhPageHeader", passThrough("header"));
        app.component("RhCard", passThrough("section"));
        app.component("RhSearchField", passThrough("div"));
        app.component("RhKpiStrip", passThrough("div"));
        app.component("RhEmpty", passThrough("div"));
        app.component("RhTabs", passThrough("div"));
        app.component("RhPagination", passThrough("div"));
        app.component("Icon", passThrough("span"));
        app.component("NuxtLink", passThrough("a"));
        app.component("AppCapabilityGate", passThrough());
        app.component("AppPaidActionConfirm", passThrough("div"));
        app.component("ResearchMarketSelect", passThrough("div"));
        app.component("ResearchHistoryList", passThrough("div"));
        app.component("ResearchDomainKeywords", passThrough("div"));
        app.component("ResearchDomainPages", passThrough("div"));
        app.component("ResearchDomainOverview", passThrough("div"));
        app.component("ResearchExportMenu", passThrough("div"));
        app.component("ResearchFilterPopover", passThrough("div"));
        app.component("ResearchSaveModal", passThrough("div"));
        app.component("AppFilterSelect", passThrough("div"));
      },
    );
    await settle();

    // RANKH-207: Scope switcher must NOT force equal 4-column grid on mobile
    // (which clipped "Subdomains" outside its active pill at 390 px).
    const scopeGroup = findAll(
      root,
      (n) =>
        n.props.role === "group" &&
        n.props["aria-label"] === "research.domain.scopeLabel",
    )[0];
    expect(scopeGroup).toBeDefined();
    const scopeWrapperClass = String(scopeGroup?.parent?.props.class ?? "");
    expect(scopeWrapperClass).not.toContain("grid-cols-4");
    expect(scopeWrapperClass).toContain("flex-wrap");
    expect(scopeWrapperClass).toContain("flex-auto");

    const scopeButtons = findAll(scopeGroup!, (n) => n.tag === "button");
    expect(scopeButtons).toHaveLength(4);
    for (const btn of scopeButtons) {
      const cls = Array.isArray(btn.props.class)
        ? btn.props.class.join(" ")
        : String(btn.props.class ?? "");
      expect(cls).toContain("justify-center");
      expect(cls).toContain("min-w-0");
    }

    // Clicking "Subdomains" toggles aria-pressed cleanly
    const subdomainsBtn = scopeButtons.find((b) =>
      textOf(b).includes("subdomains"),
    );
    expect(subdomainsBtn).toBeDefined();
    (subdomainsBtn!.props.onClick as () => void)();
    await sfcVue.nextTick();
    expect(subdomainsBtn!.props["aria-pressed"]).toBe(true);

    // UI-3: Search field ('URL enthält') inside the loaded domain results
    // takes full row width on mobile (`max-sm:basis-full`).
    const searchField = findAll(
      root,
      (n) =>
        typeof n.props.class === "string" &&
        n.props.class.includes("max-sm:basis-full"),
    )[0];
    expect(searchField).toBeDefined();
    expect(String(searchField!.props.class)).not.toContain("max-sm:flex-1");
  });

  it("UI-4: Escape closes PaidActionConfirm even when focus is outside the bar and never triggers confirm", async () => {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    vi.stubGlobal("document", {
      activeElement: null,
      body: {},
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    });

    const Component = await loadSfc(
      "app/components/app/PaidActionConfirm.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~~/shared/utils/money": money,
        },
        globals: {
          ...VUE_GLOBALS,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
        },
      },
    );

    const cancel = vi.fn();
    const confirm = vi.fn();
    const open = vi.fn();
    const action = sfcVue.reactive({
      phase: "ready" as "ready" | "running" | "closed",
      estimate: { expectedUsd: 0.05, maxUsd: 0.05, units: 1 },
      error: null,
      limit: null,
      warning: null,
      blocked: null,
      priceChange: null,
      open,
      confirm,
      cancel: () => {
        cancel();
        action.phase = "closed";
      },
    });

    mount(
      Component,
      () => ({
        action,
        title: "Abruf bestätigen",
        verb: "abrufen",
      }),
      (app) => {
        app.component("Icon", { render: () => null });
        app.component("AppAiVisibilityLimitHelp", { render: () => null });
        app.component("AppQuotaOwnerNote", { render: () => null });
      },
    );

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    for (const fn of listeners.get("keydown") ?? []) {
      fn({ key: "Escape", preventDefault, stopPropagation });
    }

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
  });

  it("UI-4b: PaidActionConfirm moves focus from the trigger button ('Suche abrufen') to 'Abbrechen' when opening and restores focus on close", async () => {
    const triggerButton = {
      isConnected: true,
      focus: vi.fn(),
    };
    const bodyEl = {};
    vi.stubGlobal("document", {
      activeElement: triggerButton,
      body: bodyEl,
      addEventListener: () => {},
      removeEventListener: () => {},
    });

    const Component = await loadSfc(
      "app/components/app/PaidActionConfirm.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~~/shared/utils/money": money,
        },
        globals: {
          ...VUE_GLOBALS,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
        },
      },
    );

    const phase = sfcVue.ref<"closed" | "estimating" | "ready">("closed");
    const estimate = sfcVue.ref<{
      expectedUsd: number;
      maxUsd: number;
      units: number;
    } | null>(null);
    const action = sfcVue.reactive({
      phase,
      estimate,
      error: null,
      limit: null,
      warning: null,
      blocked: null,
      priceChange: null,
      open: vi.fn(),
      confirm: vi.fn(),
      cancel: () => {
        phase.value = "closed";
      },
    });

    const root = mount(
      Component,
      () => ({
        action,
        title: "Suche abrufen",
        verb: "abrufen",
      }),
      (app) => {
        app.component("Icon", { render: () => null });
        app.component("AppAiVisibilityLimitHelp", { render: () => null });
        app.component("AppQuotaOwnerNote", { render: () => null });
      },
    );

    // Simulate clicking "Suche abrufen" when no other reactive flush is pending
    // (after @blur already set touched = true): closed -> estimating -> ready.
    phase.value = "estimating";
    await settle();

    const cancelBtn = findAll(
      root,
      (n) => n.tag === "button" && n.props["data-paid-cancel"] !== undefined,
    )[0];
    expect(cancelBtn).toBeDefined();
    expect(cancelBtn!.focused).toBeGreaterThanOrEqual(1);

    estimate.value = { expectedUsd: 0.02, maxUsd: 0.02, units: 1 };
    phase.value = "ready";
    await settle();
    expect(cancelBtn!.focused).toBeGreaterThanOrEqual(1);

    // Closing must restore focus to the opener button
    action.cancel();
    await sfcVue.nextTick();
    await settle();
    expect(triggerButton.focus).toHaveBeenCalledTimes(1);
  });

  it("UI-5: RhCard mounts with a wrap-threshold title block so 'Klicks pro Tag' / 'Ø Position' never squish at 390 px", async () => {
    const RhCard = await loadSfc("app/components/rh/RhCard.vue", {
      render: true,
      modules: { vue: sfcVue },
      globals: VUE_GLOBALS,
    });

    const Wrapper = sfcVue.defineComponent({
      render: () =>
        sfcVue.h(
          RhCard as never,
          { title: "Klicks pro Tag", subtitle: "Letzte 28 Tage" },
          {
            actions: () => sfcVue.h("button", "Zeitraum"),
            default: () => sfcVue.h("div", "Chart"),
          },
        ),
    });

    const root = mount(Wrapper, () => ({}));
    const heading = findAll(root, (n) => n.tag === "h3")[0];
    expect(heading).toBeDefined();
    expect(textOf(heading!)).toBe("Klicks pro Tag");

    const titleBlockClass = String(heading!.parent?.props.class ?? "");
    expect(titleBlockClass).toContain("min-w-[11rem]");
    expect(titleBlockClass).toContain("max-w-full");
    expect(titleBlockClass).toContain("flex-1");
    expect(titleBlockClass).not.toContain("min-w-0");

    const headerRowClass = String(heading!.parent?.parent?.props.class ?? "");
    expect(headerRowClass).toContain("flex-wrap");
  });

  it("UI-6: Search Performance 'Datenstände' and sync tables render inside overflow-x-auto scroll wrappers", async () => {
    const GoogleCard = await loadSfc(
      "app/components/app/GoogleConnectionCard.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~~/shared/utils/locale-tag": localeTag,
          "~~/shared/utils/oauth-locale": oauthLocale,
          "~/utils/prototype-format": prototypeFormat,
          "~/utils/project-syncs-state": projectSyncsState,
        },
        globals: {
          ...VUE_GLOBALS,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
          useAsyncData: () => ({
            data: sfcVue.ref(null),
            error: sfcVue.ref(null),
            refresh: vi.fn(),
          }),
          useProjectSyncOverview: () => ({
            data: sfcVue.ref({
              property: {
                siteUrl: "sc-domain:example.com",
                googleAccountEmail: "user@example.com",
                reauthRequiredAt: null,
                syncStatus: "idle",
                backfillMonths: 16,
              },
              backfill: {
                status: "completed",
                plannedStartDate: "2025-09-01",
                plannedEndDate: "2026-12-28",
                levels: [
                  {
                    level: "T1",
                    status: "completed",
                    rows: 1000,
                    firstDate: "2026-01-01",
                    lastDate: "2026-12-28",
                    coveragePercent: 100,
                  },
                ],
              },
              events: { items: [], nextCursor: null },
              lastActivity: null,
              quota: null,
            }),
            pending: sfcVue.ref(false),
            refresh: vi.fn(),
            error: sfcVue.ref(null),
          }),
        },
      },
    );

    const googleRoot = mount(
      GoogleCard,
      () => ({ projectId: "proj-1" }),
      (app) => {
        app.config.globalProperties.$t = (k: string) => k;
        app.component("RhCard", passThrough("section"));
        app.component("RhEmpty", passThrough("div"));
        app.component("Icon", passThrough("span"));
        app.component("AppCapabilityGate", passThrough());
        app.component(
          "AppPrototypeDataTable",
          sfcVue.defineComponent({
            setup: () => () => sfcVue.h("table", { "data-proto-table": "" }),
          }),
        );
        app.component("AlertDialog", passThrough("div"));
        app.component("AlertDialogContent", passThrough("div"));
        app.component("AlertDialogHeader", passThrough("div"));
        app.component("AlertDialogTitle", passThrough("div"));
        app.component("AlertDialogDescription", passThrough("div"));
        app.component("AlertDialogFooter", passThrough("div"));
        app.component("AlertDialogCancel", passThrough("button"));
        app.component("AlertDialogAction", passThrough("button"));
      },
    );

    const googleTables = findAll(
      googleRoot,
      (n) => n.props["data-proto-table"] !== undefined,
    );
    expect(googleTables.length).toBeGreaterThanOrEqual(1);
    for (const table of googleTables) {
      expect(String(table.parent?.props.class ?? "")).toContain(
        "overflow-x-auto",
      );
    }

    const BingCard = await loadSfc(
      "app/components/bing/BingConnectionCard.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~/composables/useBingStatus": {
            bingActions: () => ({
              connect: false,
              reconnect: false,
              sync: true,
              disconnect: true,
            }),
            bingState: () => ({ key: "ok", tone: "ok" }),
          },
          "~~/shared/utils/locale-tag": localeTag,
          "~~/shared/utils/oauth-locale": oauthLocale,
          "~/utils/prototype-format": prototypeFormat,
          "~/utils/project-syncs-state": projectSyncsState,
        },
        globals: {
          ...VUE_GLOBALS,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
          useAsyncData: () => ({
            data: sfcVue.ref(null),
            error: sfcVue.ref(null),
            refresh: vi.fn(),
          }),
        },
      },
    );

    const bingRoot = mount(
      BingCard,
      () => ({
        projectId: "proj-1",
        status: {
          connected: true,
          siteUrl: "https://example.com/",
          gate: "ready",
          dataThrough: { traffic: "2026-12-28" },
          datasets: [
            {
              dataset: "traffic",
              rowsWritten: 50,
              completedAt: "2026-12-28T07:00:00Z",
              status: "completed",
            },
          ],
        },
        pending: false,
        failed: false,
      }),
      (app) => {
        app.config.globalProperties.$t = (k: string) => k;
        app.component("RhCard", passThrough("section"));
        app.component("RhEmpty", passThrough("div"));
        app.component("Icon", passThrough("span"));
        app.component("AppCapabilityGate", passThrough());
        app.component(
          "AppPrototypeDataTable",
          sfcVue.defineComponent({
            setup: () => () => sfcVue.h("table", { "data-proto-table": "" }),
          }),
        );
        app.component("AlertDialog", passThrough("div"));
        app.component("AlertDialogContent", passThrough("div"));
        app.component("AlertDialogHeader", passThrough("div"));
        app.component("AlertDialogTitle", passThrough("div"));
        app.component("AlertDialogDescription", passThrough("div"));
        app.component("AlertDialogFooter", passThrough("div"));
        app.component("AlertDialogCancel", passThrough("button"));
        app.component("AlertDialogAction", passThrough("button"));
      },
    );

    const bingTables = findAll(
      bingRoot,
      (n) => n.props["data-proto-table"] !== undefined,
    );
    expect(bingTables.length).toBeGreaterThanOrEqual(1);
    for (const table of bingTables) {
      expect(String(table.parent?.props.class ?? "")).toContain(
        "overflow-x-auto",
      );
    }

    const SearchConsolePage = await loadSfc(
      "app/pages/project/[project]/settings/search-console.vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~/composables/useBingStatus": {
            useBingStatus: () => ({
              data: sfcVue.ref(null),
              error: sfcVue.ref(null),
              refresh: vi.fn(),
            }),
          },
          "~~/shared/utils/locale-tag": localeTag,
          "~/utils/project-syncs-state": projectSyncsState,
        },
        globals: {
          ...VUE_GLOBALS,
          definePageMeta: () => {},
          useRoute: () => ({ params: { project: "proj-1" }, query: {} }),
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
          useAsyncData: () => ({
            data: sfcVue.ref(null),
            error: sfcVue.ref(null),
            refresh: vi.fn(),
          }),
          useProjectEvents: () => ({
            events: sfcVue.ref([]),
            error: sfcVue.ref(null),
          }),
          useProjectSyncOverview: async () => ({
            data: sfcVue.ref({
              property: null,
              levels: [],
              events: {
                items: [
                  {
                    id: 1,
                    type: "gsc-sync-completed",
                    createdAt: "2026-12-28T07:00:00Z",
                    metadata: {},
                  },
                ],
                nextCursor: null,
              },
            }),
            pending: sfcVue.ref(false),
            refresh: vi.fn(),
            error: sfcVue.ref(null),
          }),
        },
      },
    );

    const pageRoot = mountAsyncPage(SearchConsolePage, (app) => {
      app.component("RhPageHeader", passThrough("header"));
      app.component("RhCard", passThrough("section"));
      app.component("AppGoogleConnectionCard", passThrough("div"));
      app.component("BingConnectionCard", passThrough("div"));
      app.component(
        "AppPrototypeDataTable",
        sfcVue.defineComponent({
          setup: () => () => sfcVue.h("table", { "data-proto-table": "" }),
        }),
      );
    });
    await settle();

    const pageTables = findAll(
      pageRoot,
      (n) => n.props["data-proto-table"] !== undefined,
    );
    expect(pageTables.length).toBeGreaterThanOrEqual(1);
    for (const table of pageTables) {
      expect(String(table.parent?.props.class ?? "")).toContain(
        "overflow-x-auto",
      );
    }
  });

  it("UI-7: Audit run tab bar dynamically shows and hides its right-edge scroll hint based on horizontal overflow (RANKH-203)", async () => {
    const AuditRunPage = await loadSfc(
      "app/pages/project/[project]/onpage/audit/[runCuid].vue",
      {
        render: true,
        modules: {
          vue: sfcVue,
          "~/utils/audit-model": auditModel,
          "~/utils/audit-results": auditResults,
          "~~/shared/utils/detail-format": detailFormat,
          "~/utils/section-state": sectionState,
        },
        globals: {
          ...VUE_GLOBALS,
          definePageMeta: () => {},
          useRoute: () => ({
            params: { project: "proj-1", runCuid: "run-1" },
            query: {},
          }),
          useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
          useLocalePath: () => (p: string) => p,
          useI18n: () => ({
            t: (key: string) => key,
            locale: sfcVue.ref("de"),
          }),
          showInTopbar: () => {},
          useProjectEvents: () => ({ events: sfcVue.ref([]) }),
          useAsyncData: () => ({
            data: sfcVue.ref({
              pages: [
                { url: "https://example.com/" },
                { url: "https://example.com/a" },
              ],
              status: "completed",
            }),
            refresh: vi.fn(),
          }),
          useSectionResource: async () => ({
            data: sfcVue.ref({
              cuid: "run-1",
              status: "completed",
              createdAt: "2026-12-28T07:00:00Z",
              completedAt: "2026-12-28T07:05:00Z",
              pagesCrawled: 42,
              prunedAt: null,
              summary: {
                findings: { total: 7, critical: 1, high: 2, medium: 4 },
              },
              counts: {},
            }),
            status: sfcVue.ref("success"),
            error: sfcVue.ref(null),
            refresh: vi.fn(),
          }),
          $fetch: vi.fn(),
        },
      },
    );

    const root = mountAsyncPage(AuditRunPage, (app) => {
      app.component("RhPageHeader", passThrough("header"));
      app.component("RhCard", passThrough("section"));
      app.component("RhEmpty", passThrough("div"));
      app.component("NuxtLink", passThrough("a"));
      app.component("Icon", passThrough("span"));
      app.component("AppCapabilityGate", passThrough());
      app.component("AuditOverview", passThrough("div"));
      app.component("AuditIssues", passThrough("div"));
      app.component("AuditPages", passThrough("div"));
      app.component("AuditLighthouse", passThrough("div"));
      app.component("AuditProgress", passThrough("div"));
    });
    await settle();

    const nav = findAll(
      root,
      (n) => n.tag === "nav" && typeof n.props.onScroll === "function",
    )[0];
    expect(nav).toBeDefined();

    // Compact mobile tab sizing & visible Performance badge count
    const tabLinks = findAll(nav!, (n) => n.tag === "a");
    expect(tabLinks).toHaveLength(4);
    expect(textOf(tabLinks[3]!)).toContain("2");
    expect(String(nav!.props.class ?? "")).toContain("text-[13px]");

    // Simulate horizontal overflow at 390 px: scroll hint must appear
    Object.assign(nav!, { scrollWidth: 420, clientWidth: 350, scrollLeft: 0 });
    (nav!.props.onScroll as () => void)();
    await sfcVue.nextTick();
    expect(
      findAll(root, (n) => n.props["data-tab-scroll-hint"] !== undefined),
    ).toHaveLength(1);

    // Scrolling to the right edge must hide the hint
    Object.assign(nav!, { scrollLeft: 70 });
    (nav!.props.onScroll as () => void)();
    await sfcVue.nextTick();
    expect(
      findAll(root, (n) => n.props["data-tab-scroll-hint"] !== undefined),
    ).toHaveLength(0);
  });
});
