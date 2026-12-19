/* The combined Search Performance pages rendered with the English texts: the
   same columns for Google, Bing and both, whatever the source, and what a
   project without Bing, with expired access and with a failed request gets.
   Child components print what they are handed. */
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
const meta = (patch: Record<string, unknown> = {}) => ({
  connected: true,
  reauthRequired: false,
  excludedReason: null,
  weeks,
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
const bingOnlyQuery = {
  ...query,
  id: "only on bing",
  query: "only on bing",
  clicks: 7,
  targetPage: null,
  targetStatus: "unset",
  bingOnly: true,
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
};
const unmatchedPage = {
  id: "https://example.com/old",
  url: "https://example.com/old",
  clicks: 3,
  impressions: 30,
  ctr: 10,
  position: 6,
  change: 0,
  unmatched: true,
};
const summary = {
  top10Pages: 1,
  totalDiscoveredPages: 1,
  httpStatusDistribution: {
    "2xx": 1,
    "3xx": 0,
    "4xx": 0,
    "5xx": 0,
    unknown: 0,
  },
  unattributed: { clicks: 0, rows: 0 },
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
  useCombinedSection: () => answered(null),
  useRhListLabels,
  useProjectData: async () => ({
    queries: vue.ref([query]),
    queriesStatus: vue.ref("success"),
    pages: vue.ref([page]),
    pagesStatus: vue.ref("success"),
    pagesSummary: vue.ref(summary),
    projects: vue.ref([{ id: "c1", name: "Example", domain: "example.com" }]),
  }),
  useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
  useRequestHeaders: () => ({}),
});

/** The column definitions a table is handed, as `key:label` text. */
const columnsOf = (output: string) =>
  [...output.matchAll(/"key":"([a-zA-Z]+)","label":"([^"]+)"/g)]
    .map((found) => `${found[1]}:${found[2]}`)
    .join("|");

const REAUTH = '"project-id":"c1","since":null';

describe.each([
  ["Suchanfragen", "queries.vue"],
  ["Seiten", "pages/index.vue"],
])("%s", (_name, file) => {
  const render = (globals: Record<string, unknown>) =>
    renderEnglish(`${root}/search-console/${file}`, {
      ...list(),
      useAsyncData: () => answered({ groups: [] }),
      ...globals,
    });
  const combined = (source: Source["source"], body: Record<string, unknown>) =>
    render({
      useSearchPerformanceSource: sourceOf({ source }),
      useCombinedSection: () => answered({ ...body, bing: meta() }),
    });
  const body = file.startsWith("queries")
    ? { queries: [query, bingOnlyQuery] }
    : { pages: [page, unmatchedPage], summary };

  it("has the same columns for Google, Bing and both", async () => {
    const google = columnsOf(await render({}));
    expect(google).not.toBe("");
    expect(columnsOf(await combined("bing", body))).toBe(google);
    expect(columnsOf(await combined("all", body))).toBe(google);
  });

  it("names the Bing weeks once and has no column group", async () => {
    const output = await combined("all", body);
    expect(output.match(/Bing weeks:/g)).toHaveLength(1);
    expect(output).not.toContain('"group":"Bing"');
    expect(output).not.toContain('"group":"Google"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("shows no Bing part for a project without a Bing site", async () => {
    const output = await render({});
    expect(output).not.toContain(REAUTH);
    expect(output).not.toContain("Bing weeks");
  });

  it("shows the reconnect banner although the source is Google", async () => {
    const output = await render({
      useSearchPerformanceSource: sourceOf({ source: "google", reauth: true }),
    });
    expect(output).toContain(REAUTH);
  });

  it("keeps the Google table when the Bing request fails", async () => {
    const output = await render({
      useSearchPerformanceSource: sourceOf({ source: "all" }),
      useCombinedSection: () => ({
        data: vue.ref(null),
        status: vue.ref("error"),
        error: vue.ref(new Error("x")),
      }),
    });
    expect(output).toContain("Bing data could not be loaded.");
    expect(output).toContain('"clicks":"1,234"');
  });

  it("explains a country filter and shows no Bing weeks", async () => {
    const output = await render({
      useRoute: route({ country: "DEU" }),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useCombinedSection: () =>
        answered({
          ...(file.startsWith("queries")
            ? { queries: [] }
            : { pages: [], summary }),
          bing: meta({ excludedReason: "country_filter", weeks: null }),
        }),
    });
    expect(output).toContain("Bing has no country");
    expect(output).not.toContain("Bing weeks:");
  });
});

describe("Suchanfragen rows", () => {
  it("links a query only Bing reports to its Bing history", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useCombinedSection: () =>
        answered({ queries: [bingOnlyQuery], bing: meta() }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).toContain('"query":"only on bing"');
    expect(output).toContain("bing-detail");
    expect(output).not.toContain("/keywords/only%20on%20bing");
  });

  it("never lists Google's rows under the Bing source", async () => {
    const output = await renderEnglish(`${root}/search-console/queries.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "bing" }),
      useCombinedSection: () => ({
        data: vue.ref(null),
        status: vue.ref("error"),
        error: vue.ref(new Error("failed")),
      }),
      useAsyncData: () => answered({ groups: [] }),
    });
    expect(output).not.toContain('"query":"wedding photos"');
    expect(output).toContain('"state":"failed"');
  });
});

describe("Seiten rows", () => {
  const render = () =>
    renderEnglish(`${root}/search-console/pages/index.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf({ source: "all" }),
      useCombinedSection: () =>
        answered({ pages: [page, unmatchedPage], summary, bing: meta() }),
    });

  it("links a project page to its detail page", async () => {
    expect(await render()).toContain("/pages/p1");
  });

  it("links a Bing URL of no project page to its Bing history", async () => {
    const output = await render();
    expect(output).toContain('"page":"example.com/old"');
    expect(output).toContain("bing-detail");
    expect(output).toContain("url=https%3A%2F%2Fexample.com%2Fold");
  });
});

describe("Keyword-Gruppen", () => {
  const groups = (source: Source = {}, bing?: Record<string, unknown>) =>
    renderEnglish(`${root}/search-console/groups/index.vue`, {
      ...list(),
      useSearchPerformanceSource: sourceOf(source),
      useCombinedSection: () =>
        bing ? answered({ groups: [group], bing }) : answered(null),
      useAsyncData: (key: { value: string }) =>
        answered(
          key.value.startsWith("project-group-suggestions")
            ? { suggestions: [] }
            : { groups: [group] },
        ),
    });

  it("has the same columns for Google, Bing and both", async () => {
    const google = columnsOf(await groups());
    expect(google).toContain("rules:Rules");
    expect(columnsOf(await groups({ source: "bing" }, meta()))).toBe(google);
    expect(columnsOf(await groups({ source: "all" }, meta()))).toBe(google);
  });

  it("names the Bing weeks and has no column group", async () => {
    const output = await groups({ source: "all" }, meta());
    expect(output).toContain("Bing weeks:");
    expect(output).not.toContain('"group":"Bing"');
    expect(germanLeftovers(output)).toEqual([]);
  });

  it("is today's page for a project without Bing", async () => {
    const output = await groups();
    expect(output).not.toContain("data-bing-reauth");
    expect(output).not.toContain("Bing weeks");
  });

  it("shows the reconnect banner with expired access", async () => {
    const output = await groups({ source: "google", reauth: true });
    expect(output).toContain("data-bing-reauth");
  });
});
