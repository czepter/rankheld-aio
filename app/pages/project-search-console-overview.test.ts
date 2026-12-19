import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import * as bingSection from "../utils/bing-section";
import * as brandSplit from "../utils/brand-split";
import * as countryArticle from "../utils/country-article";
import * as gscPeriod from "../utils/gsc-period";
import * as isoDay from "../utils/iso-day";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as overviewNotes from "../utils/overview-notes";
import * as projectPagePaths from "../utils/project-page-paths";
import * as performanceFilters from "../utils/project-performance-filters";
import * as prototypeFormat from "../utils/prototype-format";
import * as rhChart from "../utils/rh-chart";
import * as rhDelta from "~~/shared/utils/rh-delta";
import * as changesUtils from "../utils/search-console-changes";
import * as section from "../utils/search-console-section";
import * as performanceOverview from "../utils/search-performance-overview";
import * as sectionStateUtils from "../utils/section-state";
import * as strikingFilters from "../utils/striking-distance-filters";
import * as brandMatch from "../../shared/utils/brand-match";
import * as countryNames from "../../shared/utils/country-names";
import * as queryPaths from "../../shared/utils/project-keyword-query-paths";
import { loadSfc, renderToString, vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";

const pagePath = "app/pages/project/[project]/search-console/index.vue";
const source = readFileSync(pagePath, "utf8");

const modules = {
  "~/utils/bing-section": bingSection,
  "~/utils/search-performance-overview": performanceOverview,
  "~/utils/brand-split": brandSplit,
  "~/utils/country-article": countryArticle,
  "~/utils/gsc-period": gscPeriod,
  "~/utils/iso-day": isoDay,
  "~~/shared/utils/locale-tag": localeTag,
  "~/utils/overview-notes": overviewNotes,
  "~/utils/project-page-paths": projectPagePaths,
  "~/utils/project-performance-filters": performanceFilters,
  "~/utils/prototype-format": prototypeFormat,
  "~/utils/rh-chart": rhChart,
  "~~/shared/utils/rh-delta": rhDelta,
  "~/utils/search-console-changes": changesUtils,
  "~/utils/search-console-section": section,
  "~/utils/section-state": sectionStateUtils,
  "~/utils/striking-distance-filters": strikingFilters,
  "~~/shared/utils/brand-match": brandMatch,
  "~~/shared/utils/country-names": countryNames,
  "~~/shared/utils/project-keyword-query-paths": queryPaths,
};

const point = (date: string) => ({
  date,
  clicks: 100,
  impressions: 2000,
  ctr: 0.05,
  position: 8,
  keywordsTop1: 1,
  keywordsTop3: 2,
  keywordsTop10: 3,
  pagesTop10: 1,
  newKeywords: 0,
  newPages: 0,
});

const overview = (trend = [point("2026-12-01")]) => ({
  totalClicks: 6420,
  totalImpressions: 218_400,
  avgCtr: 0.0294,
  avgPosition: 14.2,
  clicksDeltaPercent: 6.8,
  impressionsDeltaPercent: 4.2,
  ctrDeltaPoints: 0.07,
  positionDelta: -0.5,
  keywordsTotal: 3184,
  keywordsDelta: 212,
  pagesTotal: 187,
  pagesDelta: 6,
  keywordsTop1Total: 46,
  keywordsTop1Delta: 5,
  keywordsTop3Total: 138,
  keywordsTop3Delta: 11,
  keywordsTop10Total: 412,
  keywordsTop10Delta: 38,
  pagesTop10Total: 94,
  pagesTop10Delta: -3,
  newKeywordsTotal: 268,
  newKeywordsDelta: 41,
  newPagesTotal: 9,
  newPagesDelta: 2,
  trend,
});

const change = (key: string, now: number, before: number, extra = {}) => ({
  id: `id-${key}`,
  key,
  clicksNow: now,
  clicksBefore: before,
  difference: now - before,
  impressionsNow: 100,
  impressionsBefore: 100,
  positionNow: 4.9,
  positionBefore: 6.8,
  state: "existing",
  ...extra,
});

const changes = {
  dimension: "query",
  gained: [
    change("hochzeitsfotograf jena", 214, 142),
    change("fotoshooting jena", 64, 0, {
      state: "new",
      positionBefore: null,
    }),
  ],
  lost: [change("beispiel-studio jena", 312, 389)],
};

const segment = (clicks: number) => ({
  clicks,
  impressions: clicks * 10,
  position: 2,
});
const split = {
  status: "ready",
  series: [{ date: "2026-12-01", nonBrand: segment(62), brand: segment(38) }],
  unsplit: [],
  totals: { brandClicks: 38, nonBrandClicks: 62, propertyClicks: 130 },
  hiddenQueriesNote: true,
};

const answers: Record<string, unknown> = {
  overview: overview(),
  pages: {
    pages: [
      {
        id: "p",
        url: "https://beispiel.de/preise/",
        clicks: 266,
        position: 5.9,
      },
    ],
  },
  "query-insights": {
    positionBuckets: [
      { bucket: "top3", queries: 4, clicks: 2840, impressions: 9000 },
    ],
    totalQueries: 4,
    opportunities: [
      {
        id: null,
        query: "fotostudio jena",
        impressions: 6110,
        ctr: 0.014,
        bucketCtr: 0.031,
        position: 6.8,
        clicks: 1,
      },
    ],
    scannedFrom: "2026-09-10",
  },
  annotations: { annotations: [] },
  "search-console/changes": changes,
  "search-console/brand-split": split,
  "search-console/countries": { countries: [] },
  "brand-rules": {
    terms: [],
    rules: [{ effect: "brand", mode: "contains", term: "beispiel" }],
    hasBrandTerms: true,
  },
};

const stub =
  (tag: string, ...shown: string[]) =>
  (
    props: Record<string, unknown>,
    { slots }: { slots: Record<string, (() => unknown) | undefined> },
  ) =>
    vue.h(tag, [
      ...shown.map((name) => String(props[name] ?? "")),
      slots.actions?.() as never,
      slots.chart?.() as never,
      slots.default?.() as never,
    ]);

/** A Bing site is connected; `answer` is what `search-performance/overview` says. */
type BingCase = { answer?: unknown; failed?: boolean };

async function renderPage({
  query = {} as Record<string, unknown>,
  overrides = {},
  connected = true,
  pending = [] as string[],
  locale = "de" as "de" | "en",
  bing = null as BingCase | null,
} = {}) {
  const t = locale === "en" ? englishT : germanT;
  const requests: string[] = [];
  const data = { ...answers, ...overrides } as Record<string, unknown>;
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watchEffect: vue.watchEffect,
    resolveComponent: vue.resolveComponent,
    definePageMeta: () => {},
    useHead: () => {},
    createError: (error: unknown) => error,
    useRoute: () => ({ params: { project: "c1" }, query }),
    useRouter: () => ({ replace: () => {} }),
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useLocalePath: () => (path: string) => path,
    useProjectData: async () => ({
      projects: vue.ref([
        { id: "c1", name: "Studio", domain: "https://beispiel.de" },
      ]),
    }),
    useSearchPerformanceSource: () => {
      const source =
        typeof query.source === "string"
          ? query.source
          : bing
            ? "all"
            : "google";
      return {
        source: vue.ref(source),
        available: vue.ref(bing !== null),
        includeGoogle: vue.ref(source !== "bing"),
        includeBing: vue.ref(bing !== null && source !== "google"),
        needsReconnect: vue.ref(false),
        status: vue.ref(null),
      };
    },
    useSearchPerformanceOverview: (
      _project: string,
      chosen: { value: string | null },
      search?: { value: string },
    ) => {
      if (chosen.value) {
        requests.push(
          `search-performance/overview?source=${chosen.value}&${search?.value ?? ""}`,
        );
      }
      return {
        data: vue.ref(
          bing?.failed || !chosen.value ? null : (bing?.answer ?? null),
        ),
        status: vue.ref(bing?.failed ? "error" : "success"),
        error: vue.ref(bing?.failed ? new Error("x") : null),
      };
    },
    useProjectDataFreshness: async () => ({
      data: vue.ref({ gscConnected: connected }),
    }),
    useSectionResource: async (
      _project: string,
      resource: string,
      search?: { value: string },
    ) => {
      requests.push(`${resource}?${search?.value ?? ""}`);
      const waiting = pending.includes(resource);
      return {
        data: vue.ref(waiting ? null : data[resource]),
        status: vue.ref(waiting ? "pending" : "success"),
        error: vue.ref(null),
      };
    },
  };
  const load = (path: string) =>
    loadSfc(path, { modules, globals, render: true });

  const app = vue.createSSRApp({
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(Page as never) }),
  });
  const Page = await load(pagePath);
  app.config.globalProperties.$t = t as never;
  for (const [name, file] of [
    ["AppSearchConsoleChanges", "app/SearchConsoleChanges"],
    ["AppBrandSplitCard", "app/BrandSplitCard"],
    ["RhRow", "rh/RhRow"],
    ["RhRowList", "rh/RhRowList"],
    ["RhMeter", "rh/RhMeter"],
    ["RhSegmented", "rh/RhSegmented"],
  ] as const) {
    app.component(name, await load(`app/components/${file}.vue`));
  }
  app.component("NuxtLink", stub("a", "to", "aria-label"));
  app.component("RhPageHeader", stub("header", "title", "description"));
  app.component("RhCard", stub("section"));
  app.component("RhChartCard", await load("app/components/rh/RhChartCard.vue"));
  app.component("RhSegToggle", stub("seg", "chartLabel", "tableLabel"));
  app.component(
    "RhKpiStrip",
    (
      props: {
        kpis?: {
          label: string;
          value: string;
          unit?: string;
          change: string | null;
          note?: string;
          info?: string;
          infoLabel?: string;
        }[];
      },
      { slots }: { slots: Record<string, (() => unknown) | undefined> },
    ) =>
      vue.h("dl", [
        ...(props.kpis ?? []).map((kpi) =>
          vue.h(
            "dt",
            [
              kpi.label,
              kpi.value,
              kpi.unit,
              kpi.change,
              kpi.note,
              kpi.info,
              kpi.infoLabel,
            ]
              .filter(Boolean)
              .join(" | "),
          ),
        ),
        slots.default?.() as never,
      ]),
  );
  app.component("RhLineChart", stub("chart", "summary"));
  app.component(
    "RhStackedBarChart",
    (props: {
      categories: { values: number[] | null }[];
      series: { key: string }[];
    }) =>
      vue.h("stacked", {
        "data-series": props.series.map((entry) => entry.key).join(","),
        "data-totals": props.categories
          .map((entry) => (entry.values ?? []).join("+"))
          .join(";"),
      }),
  );
  app.component("AppFilterSelect", stub("select-stub", "label"));
  app.component("AppSourceSwitch", (props: { available?: boolean }) =>
    props.available ? vue.h("source-switch") : null,
  );
  app.component("AppBingReauthNotice", stub("reauth"));
  app.component("RhChip", stub("chip"));
  app.component(
    "RhKpi",
    (
      props: Record<string, unknown>,
      { slots }: { slots: Record<string, (() => unknown) | undefined> },
    ) =>
      vue.h("kpi", [
        [props.label, props.value, props.change].filter(Boolean).join(" | "),
        slots.note?.() as never,
      ]),
  );
  app.component("Switch", stub("switch-stub"));
  return { html: await renderToString(app), requests };
}

const ordered = (html: string, needles: string[]) => {
  const found = needles.map((needle) => html.indexOf(needle));
  expect(found.every((index) => index > -1)).toBe(true);
  expect([...found].sort((a, b) => a - b)).toEqual(found);
};

describe("Search Console overview", () => {
  it("reads from the top: figures, brand split, changes, lists, chances", async () => {
    const { html } = await renderPage();

    ordered(html, [
      "Klicks",
      "Keywords gesamt",
      "Marke und Nicht-Marke, Klicks pro Tag",
      "Größte Veränderungen",
      "Gewinne",
      "Rückgänge",
      "Klicks nach Position",
      "Top-Seiten",
      "Chancen",
    ]);
    expect(html).toContain(" gegen ");
    expect(html).toContain("Anteil der Klicks");
    expect(html).toContain("38 %");
    /* 130 clicks of the property, 100 of them with a query. */
    expect(html).toContain("Klicks ohne Suchanfrage");
    expect(html).toContain(">30<");
  });

  it("asks for the last 28 days and the window before them", async () => {
    const { requests } = await renderPage();
    const range = gscPeriod.gscPeriodRange("28d");
    const before = brandSplit.comparisonRange(range, "previous");

    const splits = requests.filter((request) =>
      request.startsWith("search-console/brand-split"),
    );
    expect(splits[0]).toContain(`startDate=${range.startDate}`);
    expect(splits[1]).toContain(`startDate=${before.startDate}`);
    expect(splits[1]).toContain(`endDate=${before.endDate}`);
  });

  it("tags new and brand queries and links a row to its detail page", async () => {
    const { html } = await renderPage();

    expect(html).toContain("Klicks 142 → 214");
    expect(html).toContain("Position – → 4,9");
    expect(html).toContain("+72");
    expect(html).toContain("−77");
    expect(html).toContain(">neu<");
    expect(html).toContain(">Marke<");
    expect(html).toContain("id-hochzeitsfotograf");
  });

  it("locks the brand filter on the pages list and asks without it", async () => {
    const { html, requests } = await renderPage({
      query: { changes: "pages", brand: "branded" },
    });

    expect(html).toContain("Seiten haben keine Suchanfrage");
    expect(requests).toContainEqual(
      expect.stringMatching(
        /^search-console\/changes\?dimension=page&.*brand=all$/,
      ),
    );
  });

  it("passes the brand filter on to the lists", async () => {
    const { requests } = await renderPage({ query: { brand: "non_branded" } });

    for (const resource of ["search-console/changes", "query-insights"]) {
      expect(requests).toContainEqual(
        expect.stringMatching(new RegExp(`^${resource}\\?.*brand=non_branded`)),
      );
    }
  });

  it("asks for the brand name while there is none", async () => {
    const { html } = await renderPage({
      overrides: {
        "brand-rules": { terms: [], rules: [], hasBrandTerms: false },
        "search-console/brand-split": { ...split, status: "no_terms" },
      },
    });

    expect(html).toContain("Markenname fehlt.");
    expect(html).toContain("/project/c1/settings/brand");
    expect(html).not.toContain("Markenregeln bearbeiten");
    expect(html).not.toContain("Marke und Nicht-Marke");
    expect(html).toContain("Klicks pro Tag");
  });

  it("says that the split is being recalculated", async () => {
    const { html } = await renderPage({
      overrides: {
        "search-console/brand-split": { ...split, status: "rebuilding" },
      },
    });

    expect(html).toContain("Marken-Aufteilung wird neu berechnet");
  });

  it("answers a country without data with one card and empty lists", async () => {
    const { html } = await renderPage({
      query: { country: "che" },
      overrides: {
        overview: overview([]),
        "search-console/changes": {
          dimension: "query",
          gained: [],
          lost: [],
        },
      },
    });

    ordered(html, [
      "Keine Daten für die Schweiz",
      "Google hat in diesem Zeitraum für dieses Land nichts gemeldet.",
      "Alle Länder zeigen",
      "Größte Gewinne",
      "In keinem der beiden Zeiträume gab es Klicks aus diesem Land.",
      "Größte Rückgänge",
    ]);
    expect(html).not.toContain("Klicks nach Position");
    expect(html).not.toContain("Keywords gesamt");
  });

  it("says loading in every block that still waits", async () => {
    const { html } = await renderPage({
      pending: ["search-console/changes", "query-insights", "pages"],
    });

    expect(html).toContain("Lädt …");
    expect(html).not.toContain("hochzeitsfotograf jena");
  });

  it("shows only the connect card without Search Console", async () => {
    const { html } = await renderPage({ connected: false });

    expect(html).toContain("Search Console nicht verbunden.");
    expect(html).toContain("/project/c1/settings/search-console");
    expect(html).not.toContain("Größte Veränderungen");
  });

  it("carries country and comparison to the search chances, never dates", async () => {
    const { html } = await renderPage({
      query: {
        country: "deu",
        compare: "year",
        startDate: "2026-01-01",
        endDate: "2026-03-31",
      },
    });

    expect(html).toContain(
      "/project/c1/search-console/opportunities?country=deu&amp;compare=year",
    );
    expect(html).not.toContain(
      "opportunities?country=deu&amp;compare=year&amp;",
    );
  });

  it("names the first day of the positions only when the period was cut", async () => {
    const { html } = await renderPage({
      query: { startDate: "2026-01-01", endDate: "2026-12-09" },
    });
    const { html: whole } = await renderPage();

    expect(html).toContain("Daten ab 10.09.2026");
    expect(whole).not.toContain("Daten ab");
  });

  it("reads in English, with English numbers and dates", async () => {
    const { html } = await renderPage({
      locale: "en",
      query: { startDate: "2026-01-01", endDate: "2026-12-09" },
      overrides: {
        "query-insights": {
          ...(answers["query-insights"] as object),
          positionBuckets: [
            { bucket: "top3", queries: 4, clicks: 2840, impressions: 9000 },
            { bucket: "top51plus", queries: 1, clicks: 1, impressions: 40 },
          ],
        },
      },
    });

    for (const text of [
      "Total keywords | 3,184 | +212",
      "Total pages",
      "Clicks | 6,420 | +6.8%",
      "Search queries in the top 10",
      "About Keywords top 1",
      "Clicks per day, brand and non-brand",
      "Data from 10/09/2026",
      "over 50",
      "Clicks by position",
      "Position 1–3: 2,840 clicks",
      "Position over 50: 1 click",
      "Position 5.9",
      "Opportunities as a table",
      "Search query",
      "Avg. CTR at this rank",
      "6,110",
      "1.4%",
      "Clicks 142 → 214",
      "Position – → 4.9",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(
      /Klicks|Seiten|Suchanfrage|Impressionen|Keine|Daten|gesamt|über|Chancen|Tabelle|Diagramm|Erklärung/,
    );
  });

  it.each([
    ["unsplit clicks", { "search-console/brand-split": undefined }],
    ["no data", { overview: overview([]), pages: { pages: [] } }],
  ])("has no German left with %s", async (_name, overrides) => {
    const { html } = await renderPage({ locale: "en", overrides });

    expect(html).toContain("Clicks per day");
    expect(html).not.toMatch(
      /Klicks|Seiten|Impressionen|Keine|gesamt|Tabelle|Diagramm|Lädt|Notizen/,
    );
  });

  it("says in English what is loading and what failed", async () => {
    const { html } = await renderPage({
      locale: "en",
      pending: ["query-insights", "pages"],
    });

    expect(html).toContain("Loading …");
    expect(html).not.toContain("Lädt");
  });

  it("says in English that Search Console is not connected", async () => {
    const { html } = await renderPage({ locale: "en", connected: false });

    expect(html).toContain("Search Console is not connected.");
    expect(html).toContain("Connect");
  });

  it("offers no search type or device filter", () => {
    expect(source).not.toContain("PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS");
    expect(source).not.toContain("PROJECT_PERFORMANCE_DEVICE_OPTIONS");
    expect(source).not.toContain("$fetch");
  });
});

const day = (date: string, clicks: number, impressions: number) => ({
  date,
  clicks,
  impressions,
  ctr: impressions > 0 ? clicks / impressions : 0,
  position: 0,
  keywordsTop1: 0,
  keywordsTop3: 0,
  keywordsTop10: 0,
  pagesTop10: 0,
  newKeywords: 0,
  newPages: 0,
});

/** What `search-performance/overview` answers for `bing` and `all`. */
const performance = (
  sourceName: "bing" | "all",
  patch: Record<string, unknown> = {},
) => ({
  ...overview(sourceName === "bing" ? [day("2026-12-01", 4, 150)] : []),
  projectCuid: "c1",
  startDate: "2026-11-01",
  endDate: "2026-12-01",
  compare: "previous",
  source: sourceName,
  anonymizedQueryClicks: 0,
  unattributedPageClicks: 0,
  queryClicks: 0,
  topQueries: [
    {
      id: "q1",
      query: "nur bei bing",
      clicks: 21,
      impressions: 210,
      ctr: 0.1,
      position: 3.1,
      change: null,
    },
  ],
  topPages: [
    {
      id: "p",
      url: "https://beispiel.de/preise/",
      clicks: 297,
      impressions: 2000,
      ctr: 0.1,
      position: 5.9,
      change: 0,
    },
  ],
  ...(sourceName === "all"
    ? {
        trend: [day("2026-12-01", 104, 2150)],
        trendBySource: {
          google: [day("2026-12-01", 100, 2000)],
          bing: [day("2026-12-01", 4, 150)],
        },
      }
    : {}),
  trendWeekly: [
    { ...day("2026-11-02", 50, 900), position: 8, keywordsTop10: 3 },
    { ...day("2026-11-09", 54, 1250), position: 7, keywordsTop10: 4 },
  ],
  bing: {
    connected: true,
    reauthRequired: false,
    bingExcludedReason: null,
    weeks: { from: "2026-11-02", to: "2026-11-29", droppedPartial: 0 },
  },
  ...patch,
});

const TILES = [
  "Klicks",
  "Impressionen",
  "CTR",
  "Ø Position",
  "Suchanfragen in den Top 10",
  "Keywords gesamt",
  "Keywords Top 1",
  "Keywords Top 3",
  "Seiten gesamt",
  "Seiten Top 10",
  "Neue Keywords",
  "Neue Seiten",
];

describe("Search Performance overview with Bing", () => {
  it("asks for nothing of Bing and shows no switch without a Bing site", async () => {
    const { html, requests } = await renderPage();

    expect(
      requests.some((request) => request.startsWith("search-performance/")),
    ).toBe(false);
    expect(html).not.toContain("<source-switch");
    expect(html).toContain("Search Performance");
  });

  it("asks for the same period and country with the chosen source", async () => {
    const { requests } = await renderPage({
      bing: { answer: performance("all") },
    });

    const range = gscPeriod.gscPeriodRange("28d");
    const asked = requests.find((request) =>
      request.startsWith("search-performance/overview"),
    );
    expect(asked).toContain("source=all");
    expect(asked).toContain(`startDate=${range.startDate}`);
    expect(asked).toContain("country=all");
  });

  it.each([
    ["google", undefined],
    ["bing", performance("bing")],
    ["all", performance("all")],
  ] as const)(
    "%s: the same two strips and the same blocks, no source labels",
    async (name, answer) => {
      const { html } = await renderPage({
        query: { source: name },
        bing: { answer },
      });

      ordered(html, [...TILES]);
      ordered(html, ["Klicks pro Tag", "Top-Seiten"]);
      /* No source sections, no per-source rows, no crawl strip. */
      expect(html).not.toContain("<chip");
      expect(html).not.toContain("<duo");
      expect(html).not.toContain("Gecrawlte Seiten");
    },
  );

  it("all: stacks Google and Bing clicks per day", async () => {
    const { html } = await renderPage({
      query: { source: "all" },
      bing: { answer: performance("all") },
      overrides: { "search-console/brand-split": undefined },
    });

    expect(html).toContain('data-series="google,bing"');
    expect(html).toContain("100+4");
    expect(html).toContain("data-stacked-legend");
    expect(html).toContain("Google");
    expect(html).toContain("Bing");
  });

  it("all: with a brand split it is the one clicks card, like Google and Bing", async () => {
    const counts: number[] = [];
    for (const name of ["google", "bing", "all"] as const) {
      const { html } = await renderPage({
        query: { source: name },
        bing: { answer: name === "google" ? undefined : performance(name) },
      });
      expect(html).not.toContain('data-series="google,bing"');
      counts.push(html.match(/<chart/g)?.length ?? 0);
    }
    expect(new Set(counts).size).toBe(1);
  });

  it("google and bing draw one line of clicks, no stack", async () => {
    for (const [name, answer] of [
      ["google", undefined],
      ["bing", performance("bing")],
    ] as const) {
      const { html } = await renderPage({
        query: { source: name },
        bing: { answer },
      });
      expect(html).toContain("<chart");
      expect(html).not.toContain("<stacked");
    }
  });

  it("names the Bing weeks once when Bing is in, never for Google", async () => {
    for (const name of ["bing", "all"] as const) {
      const { html } = await renderPage({
        query: { source: name },
        bing: { answer: performance(name) },
      });
      expect(html.match(/Bing-Wochen/g)?.length).toBe(1);
    }
    const { html } = await renderPage({ query: { source: "google" } });
    expect(html).not.toContain("Bing-Wochen");
  });

  it.each(["bing", "all"] as const)(
    "%s: the same blocks in the same order as Google",
    async (name) => {
      const { html } = await renderPage({
        query: { source: name },
        bing: { answer: performance(name) },
      });

      ordered(html, [
        "Größte Veränderungen",
        "Klicks nach Position",
        "Top-Seiten",
        "297",
        "Chancen",
      ]);
      expect(html).toContain("Marke");
      expect(html).not.toContain("Top-Suchanfragen");
      expect(html).not.toContain("nur bei bing");
    },
  );

  it("falls back to the Google view with a notice when Bing fails", async () => {
    const { html } = await renderPage({ bing: { failed: true } });

    expect(html).toContain("Bing-Daten konnten nicht geladen werden.");
    expect(html).toContain("Größte Veränderungen");
    expect(html).toContain("Keywords gesamt");
    expect(html).not.toContain("<stacked");
  });

  it("falls back to Google when the server answers with Google figures", async () => {
    const { html } = await renderPage({
      bing: { answer: { ...performance("all"), source: "google" } },
    });

    expect(html).toContain("Größte Veränderungen");
    expect(html).not.toContain("<stacked");
  });

  it("says why Bing is missing while a country filter is on", async () => {
    const { html } = await renderPage({
      bing: {
        answer: performance("all", {
          source: "google",
          bing: {
            connected: true,
            reauthRequired: false,
            bingExcludedReason: "country_filter",
            weeks: { from: null, to: null, droppedPartial: 0 },
          },
        }),
      },
    });

    expect(html).toContain("Bing kennt kein Land");
    expect(html).toContain("Keywords gesamt");
  });

  it("asks the blocks for the source, and Google without one", async () => {
    const google = await renderPage({
      bing: { answer: performance("all") },
      query: { source: "google" },
    });
    const blocks = [
      "search-console/changes",
      "search-console/brand-split",
      "query-insights",
    ];
    for (const resource of blocks) {
      const asked = google.requests.filter((request) =>
        request.startsWith(resource),
      );
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.every((request) => !request.includes("source="))).toBe(true);
    }
    for (const name of ["bing", "all"] as const) {
      const { requests } = await renderPage({
        query: { source: name },
        bing: { answer: performance(name) },
      });
      for (const resource of blocks) {
        const asked = requests.filter((request) =>
          request.startsWith(resource),
        );
        expect(asked.length).toBeGreaterThan(0);
        expect(
          asked.every((request) => request.endsWith(`&source=${name}`)),
        ).toBe(true);
      }
    }
  });

  it("draws the same blocks for Google, Bing and both", async () => {
    const headings = [
      "Größte Veränderungen",
      "Gewinne",
      "Rückgänge",
      "Klicks nach Position",
      "Top-Seiten",
      "Chancen",
      "Anteil der Klicks",
    ];
    for (const name of ["google", "bing", "all"] as const) {
      const { html } = await renderPage({
        query: { source: name },
        bing: name === "google" ? null : { answer: performance(name) },
      });
      for (const heading of headings) expect(html).toContain(heading);
      expect(html).toContain("hochzeitsfotograf jena");
      expect(html).toContain("fotostudio jena");
    }
  });

  it("names the week when the split comes per week", async () => {
    const { html } = await renderPage({
      query: { source: "all" },
      bing: { answer: performance("all") },
      overrides: {
        "search-console/brand-split": { ...split, granularity: "week" },
      },
    });

    expect(html).toContain("Marke und Nicht-Marke, Klicks pro Woche");
    expect(html).not.toContain("Marke und Nicht-Marke, Klicks pro Tag");
  });
});
