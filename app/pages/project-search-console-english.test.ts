/* Every Search Console page in English: a few texts that must be there, and no
   German word anywhere in what the page shows or hands to its parts. The
   fixtures hold no German, so a hit is a text of the page. */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  germanLeftovers,
  i18nGlobals,
  renderEnglish,
} from "../test/english-screen";
import { vue } from "../test/load-sfc";

const root = "app/pages/project/[project]";

let useRhListLabels: unknown;

beforeAll(async () => {
  vi.stubGlobal("computed", vue.computed);
  vi.stubGlobal("useI18n", i18nGlobals.useI18n);
  ({ useRhListLabels } = await import("../composables/useRhListLabels"));
});

const query = {
  id: "q1",
  query: "wedding photos",
  clicks: 1234,
  impressions: 56_789,
  ctr: 2.17,
  position: 4.5,
  change: -2,
  firstSeenDate: "2026-03-01",
  lastSeenDate: "2026-12-01",
  targetPage: { id: "p1", url: "https://example.com/pricing" },
  targetStatus: "mismatch",
};

const page = {
  id: "p1",
  url: "https://example.com/pricing",
  title: "Pricing",
  clicks: 1234,
  impressions: 56_789,
  ctr: 2.17,
  position: 4.5,
  change: 1,
  httpStatus: 200,
};

const group = {
  id: "g1",
  name: "weddings",
  ruleCount: 1,
  matchedQueryCount: 1500,
  capped: false,
  clicks: 1234,
  impressions: 56_789,
  ctr: 2.17,
  position: 4.5,
  change: 1,
  deltaClicks: 3,
  deltaImpressions: 4,
  rules: [{ mode: "contains", term: "wedding" }],
  ruleTree: [],
};

const answered = (data: unknown) => ({
  data: vue.ref(data),
  status: vue.ref("success"),
  error: vue.ref(null),
  refresh: async () => {},
  execute: async () => {},
});

const projectData = () => ({
  queries: vue.ref([query]),
  queriesStatus: vue.ref("success"),
  pages: vue.ref([page]),
  pagesStatus: vue.ref("success"),
  pagesSummary: vue.ref({
    totalDiscoveredPages: 1500,
    httpStatusDistribution: {
      "2xx": 1,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      unknown: 0,
    },
    unattributed: { clicks: 1200, rows: 3 },
  }),
  projects: vue.ref([{ id: "c1", name: "Example", domain: "example.com" }]),
});

const route =
  (params: Record<string, string> = {}, search = {}) =>
  () => ({
    path: "/project/c1/search-console",
    params: { project: "c1", ...params },
    query: { startDate: "2026-11-01", endDate: "2026-12-01", ...search },
  });

/** The source of the page: Google only, or Bing connected and chosen. */
const sourceOf =
  (bing: "none" | "all" | "bing" = "none") =>
  () => ({
    source: vue.ref(bing === "none" ? "google" : bing),
    available: vue.ref(bing !== "none"),
    includeGoogle: vue.ref(bing !== "bing"),
    includeBing: vue.ref(bing !== "none"),
    needsReconnect: vue.ref(false),
    status: vue.ref(null),
  });

const weeks = { from: "2026-11-02", to: "2026-11-29", droppedPartial: 0 };
const bingMetrics = {
  clicks: 40,
  impressions: 800,
  ctr: 5,
  position: 3.2,
  clickPosition: 2.8,
  change: 1,
  firstSeenDate: null,
  lastSeenDate: null,
  isNew: false,
};
const bingAnswer = (patch: Record<string, unknown>) =>
  answered({
    connected: true,
    reauthRequired: false,
    bingExcludedReason: null,
    weeks,
    granularity: "week",
    total: 2,
    limit: 500,
    offset: 0,
    ...patch,
  });

const list = () => ({
  useRoute: route(),
  useRouter: () => ({ replace: () => {} }),
  useSearchPerformanceSource: sourceOf(),
  useBingSection: () => answered(null),
  useRhListLabels,
  useProjectData: async () => projectData(),
  useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
  useRequestHeaders: () => ({}),
});

describe("Search Console in English", () => {
  it("shows the query list", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useRoute: route({}, { view: "losses" }),
      useAsyncData: () => answered({ groups: [group] }),
    });

    expect(output).toContain("1 search query from 1 Nov to 1 Dec.");
    expect(output).toContain("Biggest declines");
    expect(output).toContain('"label":"Target status"');
    expect(output).toContain('"targetStatus":"Mismatch"');
    expect(output).toContain('"clicks":"1,234"');
    expect(output).toContain("Save as group");
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the query list with a column group per source", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf("all"),
      useBingSection: () =>
        bingAnswer({
          queries: [
            { id: "b1", query: "Wedding Photos", ...bingMetrics },
            { id: "b2", query: "only on bing", ...bingMetrics, clicks: 7 },
          ],
        }),
      useAsyncData: () => answered({ groups: [] }),
    });

    expect(output).toContain('"group":"Google"');
    expect(output).toContain('"group":"Bing"');
    expect(output).toContain('"label":"Impr."');
    expect(output).toContain("Bing weeks:");
    /* The same query joins on its normalized text: one row, both sources. */
    expect(output).toContain('"gClicks":"1,234"');
    expect(output).toContain('"bClicks":"40"');
    /* A query only Bing has: dashes on the Google side, no sort value. */
    expect(output).toContain('"query":"only on bing"');
    expect(output).toContain('"gClicks":"—"');
    expect(output).toContain('"gClicksSort":null');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows Bing's own query table", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf("bing"),
      useBingSection: () =>
        bingAnswer({
          queries: [{ id: "b1", query: "only on bing", ...bingMetrics }],
        }),
      useAsyncData: () => answered({ groups: [] }),
    });

    expect(output).toContain('"label":"Click position"');
    expect(output).toContain('"clickPosition":"2.8"');
    expect(output).not.toContain('"label":"Target page"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("keeps the Google table when Bing cannot answer", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf("all"),
      useBingSection: () => ({
        data: vue.ref(null),
        status: vue.ref("error"),
        error: vue.ref(new Error("x")),
      }),
      useAsyncData: () => answered({ groups: [] }),
    });

    expect(output).toContain("Bing data could not be loaded.");
    expect(output).not.toContain('"group":"Bing"');
    expect(output).toContain('"label":"Target status"');
  });

  it("shows the page list with a column group per source", async () => {
    const output = await renderEnglish(
      `${root}/search-console/pages/index.vue`,
      {
        ...list(),
        useSearchPerformanceSource: sourceOf("all"),
        useBingSection: () =>
          bingAnswer({
            pages: [
              {
                id: "p1",
                url: "https://example.com/pricing/",
                pageId: "p1",
                title: null,
                ...bingMetrics,
              },
              {
                id: "https://example.com/new",
                url: "https://example.com/new",
                pageId: null,
                title: null,
                ...bingMetrics,
                clicks: 3,
              },
            ],
          }),
      },
    );

    expect(output).toContain('"group":"Bing"');
    /* The Bing row of the same page joins the Google row on its page. */
    expect(output).toContain('"bClicks":"40"');
    expect(output).toContain('"gClicks":"1,234"');
    /* A Bing URL that belongs to no page: its own row, linked to its weeks. */
    expect(output).toContain('"page":"example.com/new"');
    expect(output).toContain(
      "/search-console/bing-detail?country=all&startDate=2026-11-01&endDate=2026-12-01&compare=previous&url=https%3A%2F%2Fexample.com%2Fnew",
    );
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the page list", async () => {
    const output = await renderEnglish(
      `${root}/search-console/pages/index.vue`,
      list(),
    );

    expect(output).toContain("1 page from 1 Nov to 1 Dec.");
    expect(output).toContain("1,200 clicks from 3 Search Console rows");
    expect(output).toContain('"label":"Discovered pages","value":"1,500"');
    expect(output).toContain('"label":"Unknown"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the group list", async () => {
    const output = await renderEnglish(
      `${root}/search-console/groups/index.vue`,
      {
        ...list(),
        useSearchPerformanceSource: () => ({
          source: vue.ref("google"),
          available: vue.ref(false),
          includeGoogle: vue.ref(true),
          includeBing: vue.ref(false),
          needsReconnect: vue.ref(false),
          status: vue.ref(null),
        }),

        /* Not async: the Bing request is not awaited and destructured at once. */
        useAsyncData: (key: { value: string }) =>
          answered(
            key.value.startsWith("project-group-suggestions")
              ? {
                  suggestions: [
                    { term: "prices", matchedQueryCount: 1200, clicks: 5 },
                  ],
                }
              : { groups: [group] },
          ),
      },
    );

    expect(output).toContain("1 group from 1 Nov to 1 Dec.");
    expect(output).toContain("1,200 keywords · 5 clicks");
    expect(output).toContain('"label":"Rules"');
    expect(output).toContain('"keywords":"1,500"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the detail of one group", async () => {
    const detail = {
      group,
      capped: false,
      members: [query],
      pages: [page],
      bestPage: page,
      trend: [
        {
          date: "2026-12-01",
          clicks: 10,
          impressions: 100,
          ctr: 10,
          position: 3,
        },
      ],
      deltas: { clicks: 4, impressions: 5, ctr: 0.5, position: 1 },
      coverage: {
        pageCount: 1500,
        pageCountDelta: 2,
        bestPosition: 1.5,
        bestPositionDelta: 1,
        top3Count: 1,
        top3CountDelta: 0,
        top10Count: 2,
        top10CountDelta: 1,
      },
    };
    const output = await renderEnglish(
      `${root}/search-console/groups/[groupId].vue`,
      {
        useRoute: route({ groupId: "g1" }),
        useSearchPerformanceSource: () => ({
          source: vue.ref("google"),
          available: vue.ref(false),
          includeGoogle: vue.ref(true),
          includeBing: vue.ref(false),
          needsReconnect: vue.ref(false),
          status: vue.ref(null),
        }),

        useRequestHeaders: () => ({}),
        useAsyncData: (key: { value: string }) =>
          answered(
            key.value.startsWith("project-group-detail")
              ? detail
              : { queries: [query] },
          ),
        useDetailNotes: () => ({
          notes: vue.ref([]),
          marks: vue.ref([]),
          failed: vue.ref(false),
          refresh: () => {},
        }),
        useRuleDrawer: () => ({
          drawerOpen: vue.ref(false),
          submitting: vue.ref(false),
          formError: vue.ref(null),
          openDrawer: () => {},
          saveRules: async () => {},
        }),
      },
    );

    expect(output).toContain('"label":"Clicks"');
    expect(output).toContain('"value":"1,234"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the detail of one search query", async () => {
    const queryDetail = {
      query: query.query,
      keywordQuery: {
        id: "q1",
        firstSeenDate: "2026-03-01",
        lastSeenDate: "2026-12-01",
        targetPage: null,
      },
      targetStatus: "none",
      pageAttributionCountryScope: "all",
      requestedCountry: "all",
      pages: [page],
      historicalPages: [],
      trend: [
        {
          date: "2026-12-01",
          clicks: 10,
          impressions: 100,
          ctr: 10,
          position: 3,
        },
      ],
      deltas: { clicks: 4, impressions: 5, ctr: 0.5, position: 1 },
      coverage: {
        pageCount: 1500,
        pageCountDelta: 2,
        bestPosition: 1.5,
        bestPositionDelta: 1,
        top3Count: 1,
        top3CountDelta: 0,
        top10Count: 2,
        top10CountDelta: 1,
      },
      bestPage: page,
      lastDate: "2026-12-01",
    };
    const nothing = () => answered(null);
    const list = answered({ keywords: [], queries: [query] });
    const output = await renderEnglish(
      "app/components/app/KeywordDetailView.vue",
      {
        useRoute: route({ query: "q1" }),
        useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
        useRequestHeaders: () => ({}),
        useProjectData: async () => projectData(),
        useAsyncData: () => answered({ pages: [], groups: [], urls: [] }),
        useMarketNames: () => ({ market: () => "", place: () => "" }),
        useDetailNotes: () => ({
          notes: vue.ref([]),
          marks: vue.ref([]),
          failed: vue.ref(false),
          refresh: () => {},
        }),
        useKeywordDetailPage: () => ({
          filters: vue.ref({
            country: "all",
            startDate: "2026-11-01",
            endDate: "2026-12-01",
            compare: "previous",
          }),
          filterQueryString: vue.ref(""),
          updateFilters: () => {},
          trackedList: list,
          queryList: list,
          listsReady: Promise.resolve(),
          trackedRows: vue.ref([]),
          queries: vue.ref([query]),
          keywordText: vue.ref(query.query),
          gscRow: vue.ref(query),
          gscQueryId: vue.ref("q1"),
          variants: vue.ref([]),
          trackedId: vue.ref(""),
          useGscDetail: () => answered(queryDetail),
          useRanking: () => ({
            ready: Promise.resolve(),
            detail: vue.ref(null),
            snapshot: vue.ref(null),
            history: vue.ref(null),
            detailRequest: nothing(),
            historyRequest: nothing(),
            snapshotRequest: nothing(),
            refresh: async () => {},
          }),
        }),
      },
      { source: "gsc", routeId: "q1" },
    );

    expect(output).toContain('"label":"Clicks"');
    expect(output).toContain('"value":"1,234"');
    expect(output).toContain('"label":"Latest data","value":"01/12/2026"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the Google card of the sync settings", async () => {
    const overview = {
      property: {
        propertyUrl: "sc-domain:example.com",
        googleAccountEmail: "owner@example.com",
        reauthRequiredAt: "2026-12-01T00:00:00Z",
        backfillMonths: 16,
      },
      quota: {
        remaining: 1500,
        limit: 2000,
        resetAt: "2026-12-02T00:00:00Z",
        googleAccountEmail: null,
      },
      lastActivity: { createdAt: "2026-12-01T10:00:00Z" },
      backfill: {
        status: "completed",
        rowsSynced: 1500,
        plannedStartDate: null,
        plannedEndDate: null,
        levels: [
          {
            level: "daily_query",
            status: "running",
            percentComplete: 41.6,
            rowsSynced: 1500,
            firstDate: "2025-02-11",
            lastDate: "2026-12-10",
          },
        ],
      },
      events: {
        items: [
          { message: { code: "backfill_queued" } },
          { message: { code: "incremental_queued" } },
          {
            message: {
              code: "backfill_done",
              params: { level: "daily_query", rows: 1234 },
            },
          },
          { message: { code: "incremental_done", params: { rows: 1 } } },
          {
            message: {
              code: "analytics_backfill_done",
              params: { days: 30, landingPageRows: 2000 },
            },
          },
          {
            message: {
              code: "analytics_sync_done",
              params: { days: 1, landingPageRows: 1 },
            },
          },
          { message: { code: "sync_error", params: { message: null } } },
        ].map((event) => ({
          ...event,
          // What the row stores; a coded row must not show it.
          title: "Fehler",
          detail: "1 Zeilen",
          createdAt: "2026-12-01T10:00:00Z",
        })),
        nextCursor: 1,
      },
    };
    const output = await renderEnglish(
      "app/components/app/GoogleConnectionCard.vue",
      {
        useProjectSyncOverview: () => ({
          data: vue.ref(overview),
          pending: vue.ref(false),
          error: vue.ref(null),
          refresh: async () => {},
        }),
      },
      { projectId: "p1" },
    );

    expect(output).toContain("via owner@example.com");
    expect(output).toContain("Sync now");
    expect(output).toContain("Access expired");
    expect(output).toContain("22 months");
    expect(output).toContain("11/02/2025 to 10/12/2026");
    expect(output).toContain('"status":"running · 42%"');
    expect(output).toContain("1,500 rows");
    expect(output).toContain('"label":"Queries"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows one sync log for Google and Bing", async () => {
    const overview = {
      property: null,
      events: {
        items: [
          { message: { code: "backfill_queued" } },
          { message: { code: "incremental_queued" } },
          {
            message: {
              code: "backfill_done",
              params: { level: "daily_query", rows: 1234 },
            },
          },
          { message: { code: "incremental_done", params: { rows: 1 } } },
          {
            message: {
              code: "analytics_backfill_done",
              params: { days: 30, landingPageRows: 2000 },
            },
          },
          {
            message: {
              code: "analytics_sync_done",
              params: { days: 1, landingPageRows: 1 },
            },
          },
          {
            type: "bing-sync-complete",
            message: {
              code: "bing_sync_done",
              params: { rows: 9640, failedDatasets: 0 },
            },
          },
          {
            type: "bing-sync-failed",
            message: {
              code: "bing_sync_failed",
              params: { rows: 3, failedDatasets: 2 },
            },
          },
          { message: { code: "sync_error", params: { message: null } } },
        ].map((event) => ({
          type: "gsc-incremental-complete",
          ...event,
          // What the row stores; a coded row must not show it.
          title: "Fehler",
          detail: "1 Zeilen",
          createdAt: "2026-12-01T10:00:00Z",
        })),
        nextCursor: 1,
      },
    };
    vi.stubGlobal("useAsyncData", () => ({
      data: vue.ref(null),
      error: vue.ref(null),
      refresh: async () => {},
    }));
    const output = await renderEnglish(`${root}/settings/search-console.vue`, {
      useRoute: route(),
      useProjectEvents: () => ({
        events: vue.ref([]),
        error: vue.ref(""),
      }),
      useProjectSyncOverview: async () => ({
        data: vue.ref(overview),
        pending: vue.ref(false),
        error: vue.ref(null),
        refresh: async () => {},
      }),
    });

    for (const text of [
      "Backfill queued",
      "GSC incremental sync queued",
      "Backfill Queries completed",
      "1,234 rows",
      "GSC incremental sync completed",
      '"detail":"1 row"',
      "30 days, 2,000 landing page rows",
      "1 day, 1 landing page row",
      "Unknown error",
      "Bing sync completed",
      "9,640 rows",
      "Bing sync failed",
      "2 datasets failed",
    ]) {
      expect(output).toContain(text);
    }
    expect(output).toContain('"source":"bing","sourceLabel":"Bing"');
    expect(output).toContain('"source":"google","sourceLabel":"Google"');
    expect(germanLeftovers(output)).toEqual([]);
  });
});
