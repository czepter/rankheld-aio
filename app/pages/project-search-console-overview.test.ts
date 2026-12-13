import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import * as brandSplit from "../utils/brand-split";
import * as countryArticle from "../utils/country-article";
import * as gscPeriod from "../utils/gsc-period";
import * as isoDay from "../utils/iso-day";
import * as localeTag from "../utils/locale-tag";
import * as overviewNotes from "../utils/overview-notes";
import * as projectPagePaths from "../utils/project-page-paths";
import * as performanceFilters from "../utils/project-performance-filters";
import * as prototypeFormat from "../utils/prototype-format";
import * as rhChart from "../utils/rh-chart";
import * as rhDelta from "../utils/rh-delta";
import * as changesUtils from "../utils/search-console-changes";
import * as section from "../utils/search-console-section";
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
  "~/utils/brand-split": brandSplit,
  "~/utils/country-article": countryArticle,
  "~/utils/gsc-period": gscPeriod,
  "~/utils/iso-day": isoDay,
  "~/utils/locale-tag": localeTag,
  "~/utils/overview-notes": overviewNotes,
  "~/utils/project-page-paths": projectPagePaths,
  "~/utils/project-performance-filters": performanceFilters,
  "~/utils/prototype-format": prototypeFormat,
  "~/utils/rh-chart": rhChart,
  "~/utils/rh-delta": rhDelta,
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

async function renderPage({
  query = {},
  overrides = {},
  connected = true,
  pending = [] as string[],
  locale = "de" as "de" | "en",
} = {}) {
  const t = locale === "en" ? englishT : germanT;
  const requests: string[] = [];
  const data = { ...answers, ...overrides } as Record<string, unknown>;
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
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
    (props: {
      kpis: {
        label: string;
        value: string;
        unit?: string;
        change: string | null;
        note?: string;
        info?: string;
        infoLabel?: string;
      }[];
    }) =>
      vue.h(
        "dl",
        props.kpis.map((kpi) =>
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
      ),
  );
  app.component("RhLineChart", stub("chart", "summary"));
  app.component("AppFilterSelect", stub("select-stub", "label"));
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
