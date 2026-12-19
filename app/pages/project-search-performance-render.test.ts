/* The combined Search Performance pages rendered with the English texts: what
   a project without Bing, with Bing, with expired access and with a failed
   Bing request gets. Child components print what they are handed. */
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

const answered = (data: unknown) => ({
  data: vue.ref(data),
  status: vue.ref("success"),
  error: vue.ref(null),
  refresh: async () => {},
  execute: async () => {},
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
const bingAnswer = (patch: Record<string, unknown> = {}) =>
  answered({
    connected: true,
    reauthRequired: false,
    bingExcludedReason: null,
    weeks,
    granularity: "week",
    total: 1,
    limit: 500,
    offset: 0,
    ...patch,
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

const route =
  (search = {}) =>
  () => ({
    path: "/project/c1/search-console",
    params: { project: "c1" },
    query: { startDate: "2026-11-01", endDate: "2026-12-01", ...search },
  });

type Source = {
  source?: "google" | "bing" | "all";
  reauth?: boolean;
  connected?: boolean;
};
const sourceOf =
  ({
    source = "google",
    reauth = false,
    connected = source !== "google" || reauth,
  }: Source = {}) =>
  () => ({
    source: vue.ref(source),
    available: vue.ref(connected),
    includeGoogle: vue.ref(source !== "bing"),
    includeBing: vue.ref(connected && source !== "google"),
    needsReconnect: vue.ref(reauth),
    status: vue.ref(null),
  });

const list = () => ({
  useRoute: route(),
  useRouter: () => ({ replace: () => {} }),
  useSearchPerformanceSource: sourceOf(),
  useBingSection: () => answered(null),
  useRhListLabels,
  useProjectData: async () => ({
    queries: vue.ref([query]),
    queriesStatus: vue.ref("success"),
    pages: vue.ref([]),
    pagesStatus: vue.ref("success"),
    pagesSummary: vue.ref(null),
    projects: vue.ref([{ id: "c1", name: "Example", domain: "example.com" }]),
  }),
  useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
  useRequestHeaders: () => ({}),
});

const REAUTH = '"project-id":"c1","since":null';
const BANNER = "data-bing-reauth";

describe("Suchanfragen", () => {
  it("shows no Bing part for a project without a Bing site", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).not.toContain(REAUTH);
    expect(output).not.toContain('"group":"Bing"');
    expect(output).not.toContain("Bing weeks");
  });

  it("shows the reconnect banner although the source is Google", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "google", reauth: true }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).toContain(REAUTH);
  });

  it("says the list is cut when Bing has more rows than it sent", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useBingSection: () =>
        bingAnswer({
          total: 1800,
          queries: [{ id: "b1", query: "only on bing", ...bingMetrics }],
        }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).toContain("Top 1 search queries");
    expect(output).toContain('"total-text":"Bing: top 1 by clicks"');
  });

  it("keeps the Bing table, empty and explained, when a country is chosen", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useRoute: route({ country: "DEU" }),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useBingSection: () =>
        bingAnswer({ bingExcludedReason: "country_filter", queries: [] }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).toContain("Bing has no country");
    expect(output).toContain('"label":"Click position"');
    expect(output).not.toContain('"label":"Target status"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("links a Bing-only row to its weekly history", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useBingSection: () =>
        bingAnswer({
          queries: [{ id: "b1", query: "only on bing", ...bingMetrics }],
        }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).toContain(
      "/search-console/bing-detail?country=all&startDate=2026-11-01&endDate=2026-12-01&compare=previous&query=only+on+bing",
    );
  });
});

describe("Keyword-Gruppen", () => {
  const groups = (bing: unknown, source: Source = { source: "all" }) =>
    renderEnglish(`${root}/search-console/groups/index.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf(source),
      useAsyncData: (key: { value: string }) =>
        key.value.startsWith("project-bing-groups")
          ? answered(bing)
          : answered(
              key.value.startsWith("project-group-suggestions")
                ? { suggestions: [] }
                : { groups: [group] },
            ),
    });

  const bingGroup = {
    groupId: "g1",
    name: "weddings",
    clicks: 12,
    impressions: 300,
    ctr: 4,
    position: 5.5,
    matchedMembers: 3,
    totalMembers: 5,
  };
  const bingGroups = (patch = {}) => ({
    connected: true,
    reauthRequired: false,
    bingExcludedReason: null,
    kind: "query",
    groups: [bingGroup],
    weeks,
    granularity: "week",
    ...patch,
  });

  it("is today's page for a project without Bing", async () => {
    const output = await groups(null, { source: "google" });
    expect(output).toContain('"label":"Rules"');
    expect(output).not.toContain('"group":"Bing"');
    expect(output).not.toContain(BANNER);
  });

  it("puts each source in its own column group", async () => {
    const output = await groups(bingGroups());
    expect(output).toContain('"group":"Google"');
    expect(output).toContain('"group":"Bing"');
    expect(output).toContain('"label":"Rules"');
    expect(output).toContain('"bingClicks":"12"');
    expect(output).toContain('"clicks":"1,234"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows the reconnect banner with expired access", async () => {
    const output = await groups(bingGroups({ reauthRequired: true }), {
      source: "google",
      reauth: true,
    });
    expect(output).toContain(BANNER);
  });

  it("keeps the Google table when the Bing request returned nothing usable", async () => {
    const output = await groups({ connected: false });
    expect(output).toContain("Bing data could not be loaded.");
    expect(output).not.toContain('"group":"Bing"');
  });
});
