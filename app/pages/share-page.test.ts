/* /s/[token]: one request, no way into the app, and every state of the views. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vueuse from "@vueuse/core";

import { loadSfc, renderToString, vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";
import { click, findAll, mount, settle, textOf } from "../test/mount";
import * as kpiSelect from "../utils/kpi-select";
import * as rhChart from "../utils/rh-chart";
import * as gapReasons from "../utils/gap-reasons";
import * as serpHeadline from "../utils/serp-headline";
import * as asOfLine from "../utils/as-of-line";
import * as auditOverview from "../utils/audit-overview";
import * as isoDay from "../utils/iso-day";
import * as onpageSection from "../utils/onpage-section";
import * as overviewKpis from "../utils/overview-kpis";
import * as searchSection from "../utils/search-console-section";
import * as lighthouse from "~~/shared/utils/lighthouse";
import * as shareView from "../utils/share-view";
import * as unknownRank from "../utils/unknown-rank";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as rhDelta from "~~/shared/utils/rh-delta";
import * as rankMovement from "~~/shared/utils/rank-movement";
import {
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

import { SHARE_AREAS } from "~~/shared/types/share";
import * as shareTypes from "~~/shared/types/share";
import type {
  ShareArea,
  ShareGroupData,
  ShareKeywordData,
  ShareOnpageData,
  ShareOverviewData,
  SharePayload,
  ShareSearchPerformanceData,
} from "~~/shared/types/share";

afterEach(() => vi.unstubAllGlobals());

const TOKEN = "secretTokenValue";

const envelope = {
  projectDomain: "beispiel-studio.de",
  periodDays: 28 as const,
  from: "2026-09-23",
  to: "2026-12-21",
  updatedAt: "2026-12-21T05:00:00.000Z",
  locale: "de" as const,
};

const keywordData: ShareKeywordData = {
  keyword: "hochzeitsfotografie jena",
  location: "Jena",
  language: "de",
  device: "desktop",
  position: 4,
  change: 7,
  bestPosition: 3,
  rankingUrl: "https://beispiel-studio.de/hochzeit/",
  lastMeasuredOn: "2026-12-21",
  positionUnknown: false,
  checkedDepth: 100,
  measurementDepth: 100,
  history: [
    { date: "2026-12-08", position: 11, unknown: false, checkedDepth: 100 },
    { date: "2026-12-09", position: 3, unknown: false, checkedDepth: 100 },
    { date: "2026-12-10", position: null, unknown: false, checkedDepth: 100 },
    { date: "2026-12-21", position: 4, unknown: false, checkedDepth: 100 },
  ],
  features: [
    { flag: "local_pack", owned: true, rank: 2 },
    { flag: "paid", owned: false, rank: null },
    { flag: "people_also_ask", owned: null, rank: null },
  ],
  results: [
    {
      position: 1,
      title: "Fremde Seite",
      url: "https://mitbewerber-a.de/hochzeit",
      isOwn: false,
    },
    {
      position: 4,
      title: "Unsere Seite",
      url: "https://beispiel-studio.de/hochzeit/",
      isOwn: true,
    },
  ],
};

const groupData: ShareGroupData = {
  measurementDepth: 100,
  name: "Hochzeit Thüringen",
  summary: {
    keywordCount: 2,
    averagePosition: 10.3,
    top3: 1,
    top10: 1,
    top20: 1,
    top100: 1,
  },
  rows: [
    {
      keyword: "fotograf gera",
      location: null,
      device: "mobile",
      position: 2,
      positionUnknown: false,
      checkedDepth: 100,
      change: -3,
      rankingUrl: "https://beispiel-studio.de/gera/",
      lastMeasuredOn: "2026-12-21",
    },
    {
      keyword: "freie trauung",
      location: "Weimar",
      device: "desktop",
      position: null,
      positionUnknown: false,
      checkedDepth: null,
      change: null,
      rankingUrl: null,
      lastMeasuredOn: null,
    },
  ],
};

const bucket = {
  top1: 1,
  top2to3: 2,
  top4to10: 5,
  top11to20: 4,
  top21to50: 3,
  top51to100: 2,
  unranked: 1,
};

const overviewData: ShareOverviewData = {
  measurementDepth: 100,
  asOf: "2026-12-21",
  trend: [
    { date: "2026-09-23", visibility: 14.2, averagePosition: 16.7 },
    { date: "2026-11-04", visibility: null, averagePosition: null },
    { date: "2026-12-21", visibility: 22.4, averagePosition: 14.1 },
  ],
  changes: { visibility: 8.2, averagePosition: -2.6, top3: 3, top10: 7 },
  distribution: { current: bucket, previous: { ...bucket, top1: 0 } },
  counts: { keywordCount: 64, top3: 9, top10: 30 },
  winners: [
    {
      keyword: "fotograf jena",
      position: 6,
      change: 8,
      measuredOn: "2026-12-22",
    },
  ],
  losers: [
    {
      keyword: "passbilder jena",
      position: null,
      change: -5,
      measuredOn: "2026-12-23",
    },
  ],
  winnersAsOf: { from: "2026-12-22", to: "2026-12-22" },
  losersAsOf: { from: "2026-12-19", to: "2026-12-23" },
  competitors: [
    { domain: "mitbewerber-a.de", isOwn: false, visibility: 31.8 },
    { domain: "beispiel-studio.de", isOwn: true, visibility: 22.4 },
  ],
};

const keyword: SharePayload = {
  ...envelope,
  view: "serp_keyword",
  data: keywordData,
};
const group: SharePayload = {
  ...envelope,
  view: "serp_group",
  data: groupData,
};
const overview: SharePayload = {
  ...envelope,
  view: "serp_overview",
  data: overviewData,
};

const pass = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

/** What the public route answers: a payload, a status, or a status with data. */
type Answer = SharePayload | number | { status: number; data: unknown };
type Route = Answer | ((area: string | undefined) => Answer | Promise<Answer>);

async function setup(
  route: Route,
  { locale = "de", area }: { locale?: "de" | "en"; area?: string } = {},
) {
  const t = locale === "de" ? germanT : englishT;
  const $fetch = vi.fn(async (_url: string, options?: unknown) => {
    const asked = (options as { query?: { area: string } } | undefined)?.query;
    const answer =
      typeof route === "function" ? await route(asked?.area) : route;
    if (typeof answer === "number") {
      throw Object.assign(new Error("refused"), { statusCode: answer });
    }
    if ("status" in answer) {
      throw Object.assign(new Error("refused"), {
        statusCode: answer.status,
        data: { statusCode: answer.status, data: answer.data },
      });
    }
    return answer;
  });
  const query = vue.reactive<Record<string, string>>(
    area === undefined ? {} : { area },
  );
  const setResponseStatus = vi.fn();
  const head: { title?: { value: string }; robots?: string } = {};
  const keys: string[] = [];

  const globals = {
    computed: vue.computed,
    watch: vue.watch,
    ref: vue.ref,
    shallowRef: vue.shallowRef,
    useTemplateRef: vue.useTemplateRef,
    onMounted: vue.onMounted,
    onUpdated: vue.onUpdated,
    onBeforeUnmount: vue.onBeforeUnmount,
    definePageMeta: () => {},
    useRoute: () => ({
      params: { token: TOKEN },
      query,
    }),
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useId: () => "gap-note",
    useRequestHeaders: () => ({ "x-forwarded-for": "203.0.113.7" }),
    useRequestEvent: () => ({}),
    setResponseStatus,
    useHead: (input: { title: { value: string } }) => {
      head.title = input.title;
    },
    useSeoMeta: (input: { robots: string }) => {
      head.robots = input.robots;
    },
    /* As Nuxt's: a changed key asks again, the old answer staying meanwhile. */
    useAsyncData: async (
      key: () => string,
      handler: () => Promise<unknown>,
    ) => {
      const data = vue.shallowRef<unknown>();
      const status = vue.ref("pending");
      let latest = 0;
      const refresh = async () => {
        const turn = ++latest;
        status.value = "pending";
        const answer = await handler();
        if (turn !== latest) return;
        data.value = answer;
        status.value = "success";
      };
      keys.push(key());
      await refresh();
      vue.watch(key, refresh);
      return { data, status, refresh };
    },
    $fetch,
  };
  const modules = {
    "~/utils/share-view": shareView,
    "~/utils/unknown-rank": unknownRank,
    "~/utils/rh-chart": rhChart,
    "~/utils/gap-reasons": gapReasons,
    "~/utils/serp-headline": serpHeadline,
    "~/utils/kpi-select": kpiSelect,
    "~~/shared/utils/rh-delta": rhDelta,
    "~~/shared/utils/rank-movement": rankMovement,
    "~~/shared/utils/locale-tag": localeTag,
    "~~/shared/utils/detail-format": detailFormat,
    "@vueuse/core": vueuse,
    "~/utils/as-of-line": asOfLine,
    "~/utils/audit-overview": auditOverview,
    "~/utils/iso-day": isoDay,
    "~/utils/onpage-section": onpageSection,
    "~/utils/overview-kpis": overviewKpis,
    "~/utils/search-console-section": searchSection,
    "~~/shared/utils/lighthouse": lighthouse,
    "~~/shared/types/share": shareTypes,
  };
  const load = (path: string) =>
    loadSfc(path, { modules, globals, render: true });

  const files: Record<string, string> = {
    AppTableScroll: "app/TableScroll",
    RhCard: "rh/RhCard",
    RhChip: "rh/RhChip",
    RhDetailKpiStrip: "rh/RhDetailKpiStrip",
    RhKpi: "rh/RhKpi",
    RhLineChart: "rh/RhLineChart",
    RhGapStrips: "rh/RhGapStrips",
    RhMeter: "rh/RhMeter",
    RhSegmented: "rh/RhSegmented",
    ShareChange: "share/ShareChange",
    ShareGroupView: "share/ShareGroupView",
    ShareHeading: "share/ShareHeading",
    ShareKeywordView: "share/ShareKeywordView",
    ShareMovers: "share/ShareMovers",
    ShareOverviewView: "share/ShareOverviewView",
    ShareOnpageView: "share/ShareOnpageView",
    ShareSearchPerformanceView: "share/ShareSearchPerformanceView",
    RhStackedBarChart: "rh/RhStackedBarChart",
  };
  const components: Record<string, unknown> = {
    AppBrandMark: pass("p"),
    Button: pass("button"),
    NuxtLink: vue.defineComponent({
      props: { to: { type: Object, required: true } },
      setup:
        (props, { slots }) =>
        () =>
          slots.default?.({
            href: `/s/x?area=${(props.to as { query: { area: string } }).query.area}`,
            navigate: () => {},
          }),
    }),
    Icon: pass("i"),
    RhKpiChart: pass("span"),
    RhNoteMarks: pass("g"),
    RhKpiPick: pass("span"),
    Popover: pass("span"),
    PopoverTrigger: pass("span"),
    PopoverContent: pass("span"),
  };
  for (const [name, file] of Object.entries(files)) {
    components[name] = await load(`app/components/${file}.vue`);
  }
  const Layout = await load("app/layouts/share.vue");
  components.NuxtLayout = vue.defineComponent({
    inheritAttrs: false,
    setup:
      (_props, { attrs, slots }) =>
      () =>
        vue.h(Layout, attrs, slots),
  });

  const page = await load("app/pages/s/[token].vue");
  const host = vue.defineComponent({
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(page as never) }),
  });
  const register = (app: {
    component: (name: string, value: never) => unknown;
  }) => {
    for (const [name, component] of Object.entries(components)) {
      app.component(name, component as never);
    }
  };
  return { $fetch, setResponseStatus, head, keys, query, host, register };
}

/** The server's render, as HTML and as the text a reader sees. */
async function render(
  answer: Route,
  options: { locale?: "de" | "en"; area?: string } = {},
) {
  const context = await setup(answer, options);
  const app = vue.createSSRApp(context.host);
  context.register(app);
  const html = await renderToString(app);
  const text = html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return { ...context, html, text };
}

/** No way from the page into the app, and no request but the public one. */
function expectClosed(page: Awaited<ReturnType<typeof render>>) {
  expect(page.$fetch.mock.calls.map(([url]) => url)).toEqual([
    `/api/share/${TOKEN}`,
  ]);
  expect(page.html).not.toContain("<a ");
  expect(page.html).not.toContain("href=");
  for (const path of ["/project", "/login", "/api/projects"]) {
    expect(page.html).not.toContain(path);
  }
}

describe("/s/[token]", () => {
  it("shows a keyword from one public request", async () => {
    const page = await render(keyword);

    expectClosed(page);
    expect(page.$fetch.mock.calls[0]![1]).toEqual({
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(page.setResponseStatus).not.toHaveBeenCalled();
    expect(page.head.robots).toBe("noindex, nofollow");
    expect(page.head.title!.value).toBe(
      "hochzeitsfotografie jena · beispiel-studio.de",
    );
    for (const shown of [
      "23.09.–21.12.2026",
      "Gemessen 21.12.2026",
      "Jena",
      "Deutsch",
      "Desktop",
      "+7",
      "Beste Position",
      "09.12.2026",
      "/hochzeit/",
      "Lokale Treffer Platz 2",
      "Anzeigen nicht drin",
      "Bilder nicht vorhanden",
      "Fragen —",
      "Suchergebnisse vom 21.12.2026",
      "Eigene Seite",
      "mitbewerber-a.de/hochzeit",
      "10.12.2026 Nicht in den Top 100",
    ]) {
      expect(page.text).toContain(shown);
    }
    /* The unranked day splits the line; it is not drawn as 0. */
    expect(page.html.match(/<polyline/g)).toHaveLength(1);
  });

  it("says that nothing was measured yet", async () => {
    const page = await render({
      ...envelope,
      updatedAt: null,
      view: "serp_keyword",
      data: {
        ...keywordData,
        location: null,
        position: null,
        change: null,
        bestPosition: null,
        rankingUrl: null,
        lastMeasuredOn: null,
        history: [],
        features: [],
        results: [],
      },
    });

    expectClosed(page);
    expect(page.text).toContain("Noch keine Messung");
    expect(page.text).not.toContain("Suchergebnisse");
    expect(page.text).not.toContain("null");
  });

  it("says which period holds no measurement", async () => {
    const page = await render({
      ...keyword,
      view: "serp_keyword",
      data: { ...keywordData, history: [], bestPosition: null },
    });

    expect(page.text).toContain("Keine Messung in diesem Zeitraum");
    expect(page.text).not.toContain("Nicht in den Top 100");
  });

  it("dates no best position when the keyword never ranked", async () => {
    const page = await render({
      ...keyword,
      view: "serp_keyword",
      data: {
        ...keywordData,
        position: null,
        bestPosition: null,
        history: [
          {
            date: "2026-11-25",
            position: null,
            unknown: false,
            checkedDepth: 100,
          },
        ],
      },
    });

    expect(page.text).toContain("Beste Position — Rankende Seite");
    expect(page.text).toContain("Nicht in den Top 100");
    expect(page.text).not.toContain("Keine Messung in diesem Zeitraum");
  });

  it("says unknown, not missing, where the list ended early", async () => {
    const page = await render({
      ...keyword,
      view: "serp_keyword",
      data: {
        ...keywordData,
        position: null,
        positionUnknown: true,
        checkedDepth: 30,
        measurementDepth: 50,
        bestPosition: null,
        history: [
          {
            date: "2026-12-21",
            position: null,
            unknown: true,
            checkedDepth: 30,
          },
        ],
      },
    });

    expect(page.text).toContain("unbekannt nur bis Platz 30 geprüft");
    expect(page.text).toContain("unbekannt (nur bis Platz 30 geprüft)");
    expect(page.text).not.toContain("Nicht in den Top");
  });

  it("names the measured depth for a page that is not ranking", async () => {
    const page = await render({
      ...keyword,
      view: "serp_keyword",
      data: {
        ...keywordData,
        position: null,
        measurementDepth: 50,
        history: [
          {
            date: "2026-12-21",
            position: null,
            unknown: false,
            checkedDepth: 50,
          },
        ],
      },
    });

    expect(page.text).toContain("Nicht in den Top 50");
    expect(page.text).not.toContain("unbekannt");
  });

  // RANKH-169: a list that ended at 30 of 50 counts as measured to 30.
  it.each([
    ["de", "Nicht in den Top 30", "Nicht in den Top 50"],
    ["en", "Not in the top 30", "Not in the top 50"],
  ] as const)(
    "names the checked depth of a list that ended at 30 (%s)",
    async (locale, shown, hidden) => {
      const page = await render(
        {
          ...keyword,
          view: "serp_keyword",
          data: {
            ...keywordData,
            position: null,
            checkedDepth: 30,
            measurementDepth: 50,
            history: [
              {
                date: "2026-12-21",
                position: null,
                unknown: false,
                checkedDepth: 30,
              },
            ],
          },
        },
        { locale },
      );

      expect(page.text).toContain(shown);
      expect(page.text).not.toContain(hidden);
      expect(page.text).not.toMatch(/unbekannt|unknown/);
    },
  );

  it("names the checked depth in the overview's last range", async () => {
    const page = await render({
      ...overview,
      view: "serp_overview",
      data: {
        ...overviewData,
        measurementDepth: 50,
        distribution: { ...overviewData.distribution, checkedDepth: 30 },
      },
    });

    expect(page.text).toContain("Platz 21–50");
    expect(page.text).toContain("Nicht in Top 30");
    expect(page.text).not.toContain("Nicht in Top 50");
  });

  it("marks an unknown position in a group row", async () => {
    const page = await render({
      ...group,
      view: "serp_group",
      data: {
        ...groupData,
        rows: [
          { ...groupData.rows[1]!, positionUnknown: true, checkedDepth: 30 },
        ],
      },
    });

    expect(page.text).toContain("unbekannt nur bis Platz 30 geprüft");
  });

  it("shows a group, with dashes for what is unknown", async () => {
    const page = await render(group);

    expectClosed(page);
    expect(page.head.title!.value).toBe(
      "Hochzeit Thüringen · beispiel-studio.de",
    );
    for (const shown of [
      "Ø Position 10,3",
      "Top 100 1",
      "fotograf gera",
      "Mobil",
      "−3",
      "/gera/",
      "21.12.",
      "freie trauung",
      "Weimar",
      "—",
    ]) {
      expect(page.text).toContain(shown);
    }
    expect(page.text).not.toContain("null");
  });

  // RANKH-115: the last range ends at the depth the owner's account measures.
  it.each([
    [30, ["Platz 21–30"], ["Platz 21–100"]],
    [20, ["Platz 11–20"], ["Platz 21"]],
  ])(
    "names the depth %s in the overview's ranges",
    async (measurementDepth, shown, hidden) => {
      const page = await render({
        ...overview,
        view: "serp_overview",
        data: { ...overviewData, measurementDepth },
      });

      for (const text of shown) expect(page.text).toContain(text);
      for (const text of hidden) expect(page.text).not.toContain(text);
    },
  );

  it.each([
    [30, ["Top 20 1", "Top 30 1"], ["Top 100"]],
    [20, ["Top 20 1"], ["Top 100"]],
  ])(
    "names the depth %s in the group's tiles",
    async (measurementDepth, shown, hidden) => {
      const page = await render({
        ...group,
        view: "serp_group",
        data: { ...groupData, measurementDepth },
      });

      for (const text of shown) expect(page.text).toContain(text);
      for (const text of hidden) expect(page.text).not.toContain(text);
    },
  );

  // RANKH-115: the smallest depths an account measures at, in both languages.
  it.each([
    [
      "de",
      ["Platz 1–3", "Platz 4–10", "Nicht in Top 10"],
      ["Platz 11", "Platz 21"],
    ],
    [
      "en",
      ["Positions 1–3", "Positions 4–10", "Not in the top 10"],
      ["Positions 11", "Positions 21"],
    ],
  ] as const)(
    "ends the overview's ranges at depth 10 (%s)",
    async (locale, shown, hidden) => {
      const page = await render(
        {
          ...overview,
          view: "serp_overview",
          data: { ...overviewData, measurementDepth: 10 },
        },
        { locale },
      );

      for (const text of shown) expect(page.text).toContain(text);
      for (const text of hidden) expect(page.text).not.toContain(text);
    },
  );

  it.each(["de", "en"] as const)(
    "stops the group's tiles at Top 10 for depth 10 (%s)",
    async (locale) => {
      const page = await render(
        {
          ...group,
          view: "serp_group",
          data: { ...groupData, measurementDepth: 10 },
        },
        { locale },
      );

      expect(page.text).toContain("Top 3 1");
      expect(page.text).toContain("Top 10 1");
      expect(page.text).not.toContain("Top 20");
      expect(page.text).not.toContain("Top 100");
    },
  );

  /** A shared keyword whose newest list of `checkedDepth` lacks the page. */
  const absentKeyword = (
    measurementDepth: number,
    checkedDepth: number,
  ): SharePayload => {
    const unknown = checkedDepth < measurementDepth;
    return {
      ...keyword,
      view: "serp_keyword",
      data: {
        ...keywordData,
        position: null,
        positionUnknown: unknown,
        checkedDepth,
        measurementDepth,
        bestPosition: null,
        history: [
          { date: "2026-12-21", position: null, unknown, checkedDepth },
        ],
      },
    };
  };

  it.each([
    ["de", 10, "Nicht in den Top 10", "unbekannt"],
    ["en", 10, "Not in the top 10", "unknown"],
    ["de", 20, "Nicht in den Top 20", "unbekannt"],
    ["en", 20, "Not in the top 20", "unknown"],
  ] as const)(
    "names the depth of a keyword not ranking (%s, %s)",
    async (locale, depth, shown, hidden) => {
      const page = await render(absentKeyword(depth, depth), { locale });

      expect(page.text).toContain(shown);
      expect(page.text).not.toContain(hidden);
    },
  );

  it.each([
    [
      "de",
      "unbekannt nur bis Platz 10 geprüft",
      "unbekannt (nur bis Platz 10 geprüft)",
      "Nicht in den Top",
    ],
    [
      "en",
      "unknown only checked to position 10",
      "unknown (only checked to position 10)",
      "Not in the top",
    ],
  ] as const)(
    "says unknown where a list at depth 20 ended at 10 (%s)",
    async (locale, figure, chart, hidden) => {
      const page = await render(absentKeyword(20, 10), { locale });

      expect(page.text).toContain(figure);
      expect(page.text).toContain(chart);
      expect(page.text).not.toContain(hidden);
    },
  );

  // RANKH-137 point 5: the ranked days before are no "±0" for today.
  it.each(["de", "en"] as const)(
    "writes no change for a keyword whose place is unknown (%s)",
    async (locale) => {
      const payload = absentKeyword(20, 10);
      const data = { ...(payload.data as ShareKeywordData), change: 0 };
      const page = await render({ ...payload, data } as SharePayload, {
        locale,
      });

      const label = locale === "de" ? "Veränderung" : "Change";
      expect(page.text).toContain(`${label} —`);
      expect(page.text).not.toContain("±0");
    },
  );

  /** The change line of each tile: its text and its colour. */
  const changeLines = (html: string) =>
    [...html.matchAll(/<[^>]*data-kpi-change[^>]*>([^<]*)</g)].map((match) => [
      match[1]!.trim(),
      /text-(green|red|fg-2)/.exec(match[0])?.[1],
    ]);

  it("shows the overview with changes against the period before", async () => {
    const page = await render(overview);

    expectClosed(page);
    expect(page.head.title!.value).toBe("SERP Tracking · beispiel-studio.de");
    for (const shown of [
      "Keywords 64",
      "Sichtbarkeit 22,4 % +8,2 Punkte",
      "Ø Position 14,1 2,6 besser",
      "Top 3 9 +3",
      "Top 10 30 +7",
      "Platz 1–3",
      "Zeitraum davor",
      "31,8 %",
      "fotograf jena",
      "+8",
      "passbilder jena",
      "−5",
    ]) {
      expect(page.text).toContain(shown);
    }
    expect(page.text).not.toContain("seit");
    expect(changeLines(page.html)).toEqual([
      ["+8,2 Punkte", "green"],
      ["2,6 besser", "green"],
      ["+3", "green"],
      ["+7", "green"],
    ]);
  });

  it("colours a loss red and writes no change without one", async () => {
    const page = await render({
      ...overview,
      view: "serp_overview",
      data: {
        ...overviewData,
        changes: {
          visibility: null,
          averagePosition: 1.5,
          top3: 0,
          top10: -2,
        },
      },
    });

    expect(changeLines(page.html)).toEqual([
      ["1,5 schlechter", "red"],
      ["±0", "fg-2"],
      ["−2", "red"],
    ]);
  });

  it("does not draw unmeasured keywords as outside the top 100", async () => {
    const page = await render({
      ...overview,
      view: "serp_overview",
      data: {
        ...overviewData,
        trend: [],
        distribution: { current: null, previous: bucket },
        competitors: [],
      },
    });

    expect(page.text).toContain("Keine Messung in diesem Zeitraum");
    expect(page.text).not.toContain("Nicht in Top 100");
    /* No legend for bars that are not drawn. */
    expect(page.text).not.toContain("Zeitraum davor");
  });

  it("copes with an overview without any data", async () => {
    const page = await render({
      ...envelope,
      updatedAt: null,
      view: "serp_overview",
      data: {
        measurementDepth: 100,
        asOf: null,
        trend: [],
        changes: {
          visibility: null,
          averagePosition: null,
          top3: null,
          top10: null,
        },
        distribution: { current: null, previous: null },
        counts: {
          keywordCount: 0,
          top3: null,
          top10: null,
        },
        winners: [],
        losers: [],
        winnersAsOf: null,
        losersAsOf: null,
        competitors: [],
      },
    });

    expectClosed(page);
    expect(page.text).toContain("Noch keine Messung");
    expect(page.text).toContain("Keine Veränderungen");
    expect(page.text).toContain("Top 3 —");
    expect(page.html).not.toContain("data-kpi-change");
    expect(page.text).not.toContain("Zeitraum davor");
    expect(page.text).not.toContain("NaN");
  });

  it("answers a dead link with 404 and nothing else", async () => {
    const page = await render(404);

    expectClosed(page);
    expect(page.setResponseStatus).toHaveBeenCalledWith({}, 404);
    expect(page.text).toContain("Link nicht verfügbar");
    expect(page.text).not.toContain("Erneut versuchen");
    expect(page.head.title!.value).toBe("Link nicht verfügbar");
    expect(page.html).not.toContain(TOKEN);
  });

  it("asks to come back later after a 429", async () => {
    const page = await render(429);

    expect(page.setResponseStatus).toHaveBeenCalledWith({}, 429);
    expect(page.text).toContain("Bitte später erneut versuchen.");
    expect(page.head.title!.value).not.toContain(TOKEN);
  });

  it("offers a retry after a server failure", async () => {
    const context = await setup(503);
    const root = mount(context.host, () => ({}), context.register);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(context.setResponseStatus).toHaveBeenCalledWith({}, 503);
    expect(textOf(root)).toContain("Seite nicht geladen");
    click(root, "Erneut versuchen");
    expect(context.$fetch).toHaveBeenCalledTimes(2);
  });

  it("names the days the winners and losers speak for", async () => {
    const german = await render(overview);
    expect(german.text).toContain("Gewinner Stand 22.12.2026");
    expect(german.text).toContain("Verlierer Stand 19.12.2026–23.12.2026");

    const english = await render(overview, { locale: "en" });
    expect(english.text).toContain("As of 22/12/2026");
    expect(english.text).toContain("As of 19/12/2026–23/12/2026");
  });

  /* RANKH-148: the scenario every reader shares, as the server sends it. */
  const scenarioMovers = (up: boolean) =>
    SCENARIO_KEYWORDS.flatMap((entry) => {
      const movement = scenarioMovement(entry);
      if (!movement || rankMovement.movedUp(movement) !== up) return [];
      return [{ entry, movement }];
    })
      .sort((a, b) => rankMovement.byLargestMovement(a.movement, b.movement))
      .map(({ entry, movement }) => ({
        keyword: entry.keyword,
        position: entry.after,
        change: movement.kind === "moved" ? movement.from - movement.to : null,
        crossed:
          movement.kind === "moved"
            ? null
            : { kind: movement.kind, depth: movement.depth },
        measuredOn: "2026-12-24",
      }));
  const scenarioOverview: SharePayload = {
    ...overview,
    view: "serp_overview",
    data: {
      ...overviewData,
      measurementDepth: 30,
      winners: scenarioMovers(true),
      losers: scenarioMovers(false),
      winnersAsOf: { from: "2026-12-24", to: "2026-12-24" },
      losersAsOf: { from: "2026-12-24", to: "2026-12-24" },
    },
  };

  it.each([
    [
      "de",
      "Verlierer Stand 24.12.2026",
      "zahnarzt jena 30+ herausgefallen Aus den Top 30 gefallen",
      "zahnarzt weimar 25 −20",
      "zahnarzt gera 4 neu Neu in den Top 30",
      "Keine Veränderungen",
    ],
    [
      "en",
      "As of 24/12/2026",
      "zahnarzt jena 30+ dropped out Dropped out of the top 30",
      "zahnarzt weimar 25 −20",
      "zahnarzt gera 4 new New in the top 30",
      "No changes",
    ],
  ] as const)(
    "lists keywords that left or entered the list as losers and winners (%s)",
    async (locale, asOf, left, moved, entered, none) => {
      const page = await render(scenarioOverview, { locale });

      expect(page.text).toContain(asOf);
      expect(page.text).toContain(left);
      expect(page.text).toContain(moved);
      expect(page.text).toContain(entered);
      expect(page.text).not.toContain(none);
      const order = SCENARIO_EXPECTED.losers.map((name) =>
        page.text.indexOf(name),
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
    },
  );

  it("still loads a payload stored before RANKH-148, without `crossed`", async () => {
    const page = await render(overview);
    expect(page.text).toContain("passbilder jena — −5");
    expect(page.text).toContain("fotograf jena 6 +8");
  });

  // RANKH-144: tiles, positions and competitors each name their day.
  it.each([
    [
      "de",
      "Stand 21.12.2026",
      ["Keywords", "Positionen", "Sichtbarkeit im Vergleich"],
    ],
    [
      "en",
      "As of 21/12/2026",
      ["Keywords", "Positions", "Visibility compared"],
    ],
  ] as const)(
    "dates the tiles, positions and competitors (%s)",
    async (locale, line, [firstTile, positions, competitors]) => {
      const page = await render(overview, { locale });

      expect(page.text).toContain(`${line} ${firstTile} 64`);
      expect(page.text).toContain(`${positions} ${line}`);
      expect(page.text).toContain(`${competitors} ${line}`);
      expect(page.text.split(line)).toHaveLength(4);
    },
  );

  it.each([
    ["de", "unbekannt", "22,4"],
    ["en", "unknown", "22.4"],
  ] as const)(
    "writes unknown for a competitor without a visibility (%s)",
    async (locale, unknown, own) => {
      const page = await render(
        {
          ...overview,
          view: "serp_overview",
          data: {
            ...overviewData,
            competitors: [
              { domain: "beispiel-studio.de", isOwn: true, visibility: 22.4 },
              { domain: "mitbewerber-a.de", isOwn: false, visibility: null },
            ],
          },
        },
        { locale },
      );

      expect(page.text).toContain(`mitbewerber-a.de ${unknown}`);
      expect(page.text).toContain(`beispiel-studio.de ${own}`);
      expect(page.text).not.toMatch(/mitbewerber-a\.de 0/);
    },
  );

  // RANKH-138: measured, but no complete day in the period.
  it.each([
    [
      "de",
      "unbekannt",
      ["Positionen", "Sichtbarkeit im Vergleich"],
      "Keine Messung",
      "Stand",
    ],
    [
      "en",
      "unknown",
      ["Positions", "Visibility compared"],
      "No measurement",
      "As of",
    ],
  ] as const)(
    "says unknown where no day of the period is complete (%s)",
    async (locale, unknown, [positions, competitors], unmeasured, asOf) => {
      const page = await render(
        {
          ...overview,
          view: "serp_overview",
          data: {
            ...overviewData,
            asOf: null,
            trend: [
              { date: "2026-12-21", visibility: null, averagePosition: null },
            ],
            distribution: { current: null, previous: null },
            winners: [],
            losers: [],
            winnersAsOf: null,
            losersAsOf: null,
            competitors: [],
          },
        },
        { locale },
      );

      expect(page.text).toContain(`${positions} ${unknown}`);
      expect(page.text).toContain(`${competitors} ${unknown}`);
      /* The trend, the positions and the competitors. */
      expect(page.text.split(unknown)).toHaveLength(4);
      expect(page.text).not.toContain(unmeasured);
      expect(page.text).not.toContain(asOf);
      expect(page.html).not.toContain("<polyline");
    },
  );

  /** Two measured days on each side of an incomplete one. */
  const gapped: SharePayload = {
    ...overview,
    view: "serp_overview",
    data: {
      ...overviewData,
      trend: [
        { date: "2026-09-23", visibility: 14.2, averagePosition: 16.7 },
        { date: "2026-10-01", visibility: 15, averagePosition: 16 },
        { date: "2026-11-04", visibility: null, averagePosition: null },
        { date: "2026-12-01", visibility: 20, averagePosition: 15 },
        { date: "2026-12-21", visibility: 22.4, averagePosition: 14.1 },
      ],
    },
  };

  it.each([
    ["de", "04.11.2026"],
    ["en", "04/11/2026"],
  ] as const)(
    "leaves a gap in the trend for an incomplete day (%s)",
    async (locale, date) => {
      const page = await render(gapped, { locale });

      /* The line breaks; the day has no point to hover and no 0 in the table. */
      expect(page.html.match(/<polyline/g)).toHaveLength(2);
      expect(page.html.match(/<title>/g)).toHaveLength(4);
      expect(page.text).toContain(`${date} —`);
      expect(page.text).not.toContain(`${date} 0`);
    },
  );

  it.each([
    ["de", "Ø Position", "04.11.2026", "23.09.2026 16,7"],
    ["en", "Avg. position", "04/11/2026", "23/09/2026 16.7"],
  ] as const)(
    "leaves the same gap for the average position (%s)",
    async (locale, metric, date, measured) => {
      const context = await setup(gapped, { locale });
      const root = mount(context.host, () => ({}), context.register);
      await settle();
      click(root, metric);
      await settle();

      expect(textOf(root)).toContain(measured);
      expect(findAll(root, (node) => node.tag === "polyline")).toHaveLength(2);
      expect(textOf(root)).toContain(`${date} —`);
      expect(textOf(root)).not.toContain(`${date} 0`);
    },
  );

  /* RANKH-160: the line goes on across the day, dashed, and the day says
     why it has no value; kinds and counts only, no keyword. */
  const explained: SharePayload = {
    ...gapped,
    data: {
      ...(gapped.data as ShareOverviewData),
      trendGaps: [
        {
          date: "2026-11-04",
          visibility: [
            {
              kind: "shortList",
              count: 1,
              checkedDepth: 30,
              measuredOn: null,
              of: "own",
            },
          ],
          averagePosition: [
            {
              kind: "missed",
              count: 2,
              checkedDepth: null,
              measuredOn: "2026-11-02",
              of: "own",
            },
          ],
        },
      ],
    },
  };

  it.each([
    [
      "de",
      "4. Nov.: kein Wert. 1 Keyword unbekannt: Liste nur bis Platz 30 geprüft",
    ],
    [
      "en",
      "4 Nov: no value. 1 keyword unknown: list checked only to position 30",
    ],
  ] as const)(
    "links the measured days across an incomplete one and says why (%s)",
    async (locale, label) => {
      const page = await render(explained, { locale });

      expect(page.html.match(/<polyline/g)).toHaveLength(2);
      expect(page.html.match(/data-bridge/g)).toHaveLength(1);
      expect(page.html).toContain(`aria-label="${label}"`);
      /* Still no value for the day. */
      expect(page.html.match(/<title>/g)).toHaveLength(4);
    },
  );

  it("says the reason of the average position under its own metric", async () => {
    const context = await setup(explained);
    const root = mount(context.host, () => ({}), context.register);
    await settle();
    click(root, "Ø Position");
    await settle();

    const strip = findAll(root, (node) => node.tag === "button").find(
      (node) => typeof node.props["aria-label"] === "string",
    );
    expect(strip?.props["aria-label"]).toBe(
      "4. Nov.: kein Wert. 2 Keywords unbekannt: Messung ausgeblieben (Messung vom 02.11.)",
    );
  });

  it("speaks English under the English address", async () => {
    const page = await render(overview, { locale: "en" });

    expectClosed(page);
    expect(page.text).toContain("+8.2 points");
    expect(page.text).toContain("Positions 1–3");
    expect(page.text).toContain("Visibility compared");
    expect(page.text).toContain("22.4%");
  });
});

const search: ShareSearchPerformanceData = {
  sources: ["google", "bing"],
  clicks: { value: 712, compared: 712, previous: 600 },
  impressions: { value: 14820, compared: 14820, previous: 13584 },
  ctr: { value: 0.048, compared: 0.048, previous: 0.044 },
  position: { value: 12.6, compared: 12.6, previous: 13.7 },
  /* 90 days of clicks that end three days before the period does. */
  comparedSources: ["google", "bing"],
  positionsFrom: null,
  days: rhChart
    .listDays("2026-09-23", "2026-12-18")
    .map((date) => ({ date, google: 5, bing: 1 })),
  queries: [
    {
      query: "fotograf jena",
      clicks: 29,
      comparedClicks: 29,
      previousClicks: 18,
      position: 7,
    },
    {
      query: "neue anfrage",
      clicks: 3,
      comparedClicks: null,
      previousClicks: null,
      position: null,
    },
  ],
  pages: [{ path: "/preise/", clicks: 48, impressions: 890 }],
  positions: [
    { key: "top3", clicks: 303 },
    { key: "top51plus", clicks: 6 },
  ],
};

const onpage: ShareOnpageData = {
  comparedOn: "2026-12-14",
  pagesLive: { value: 64, compared: 64, previous: 61 },
  httpErrors: { value: 2, compared: 2, previous: 5 },
  cwvGoodPct: { value: 89, compared: 89, previous: 83 },
  sitemapCoveragePct: { value: 94, compared: 94, previous: 94 },
  lighthouse: {
    measuredOn: "2026-12-21",
    device: "mobile",
    performance: 82,
    accessibility: 96,
    bestPractices: null,
    seo: 40,
  },
  status: [
    { date: "2026-12-01", http3xx: 9, http4xx: 2, http5xx: 0 },
    { date: "2026-12-03", http3xx: 9, http4xx: 2, http5xx: 0 },
  ],
  cwv: [{ date: "2026-12-01", goodPct: 89 }],
  problems: [{ key: "notFound", pages: 2 }],
  sitemaps: [
    {
      path: "/sitemap-posts.xml",
      urls: 19,
      readOn: "2026-12-21",
      state: "warning",
    },
    {
      path: "/sitemap-old.xml",
      urls: 0,
      readOn: "2026-12-20",
      state: "error",
    },
  ],
};

const noOnpage: ShareOnpageData = {
  comparedOn: null,
  pagesLive: { value: null, compared: null, previous: null },
  httpErrors: { value: null, compared: null, previous: null },
  cwvGoodPct: { value: null, compared: null, previous: null },
  sitemapCoveragePct: { value: null, compared: null, previous: null },
  lighthouse: null,
  status: [],
  cwv: [],
  problems: [],
  sitemaps: [],
};

const project = (
  data: { areas?: ShareArea[] } & (
    | { area: "search_performance"; search: ShareSearchPerformanceData }
    | { area: "serp_tracking"; serp: ShareOverviewData }
    | { area: "onpage"; onpage: ShareOnpageData }
  ),
): SharePayload => ({
  ...envelope,
  periodDays: 90,
  view: "project",
  data: { areas: [...SHARE_AREAS], ...data },
});

/** The tabs: each address, and which one is marked. */
const tabs = (html: string) =>
  [...html.matchAll(/<a [^>]*>/g)].map((match) => [
    /area=(\w+)/.exec(match[0])![1],
    match[0].includes('aria-current="page"'),
  ]);

describe("/s/[token] of a project link", () => {
  it("shows Search Performance with its tabs and whole weeks", async () => {
    const page = await render(project({ area: "search_performance", search }), {
      area: "search_performance",
    });

    expect(page.$fetch.mock.calls[0]![1]).toMatchObject({
      query: { area: "search_performance" },
    });
    expect(page.keys).toEqual([`share:${TOKEN}:search_performance`]);
    expect(page.head.title!.value).toBe(
      "Search Performance · beispiel-studio.de",
    );
    expect(page.html).toContain('aria-label="Bereiche"');
    expect(tabs(page.html)).toEqual([
      ["search_performance", true],
      ["serp_tracking", false],
      ["onpage", false],
    ]);
    for (const shown of [
      "Google und Bing",
      "712",
      "+18,7 %",
      "+0,4 Punkte",
      "1,1 besser",
      "Klicks pro Woche",
      "fotograf jena",
      "+11",
      "7,0",
      "890 Impressionen",
      "Über 50",
    ]) {
      expect(page.text).toContain(shown);
    }
    /* Twelve whole weeks up to the newest day; no short one at either end. */
    const bars = [
      ...page.html.matchAll(/data-bar="\d+" aria-label="([^"]+)"/g),
    ];
    expect(bars).toHaveLength(12);
    for (const [, text] of bars) {
      expect(text).toContain("Google 35, Bing 7");
    }
    expect(bars.at(-1)![1]).toContain("12.12.–18.12.");
  });

  it("ends the weeks where the slower source ends", async () => {
    const days = search.days.map((day) =>
      day.date > "2026-12-16" ? { ...day, google: 0 } : day,
    );
    const page = await render(
      project({ area: "search_performance", search: { ...search, days } }),
    );

    const bars = [
      ...page.html.matchAll(/data-bar="\d+" aria-label="([^"]+)"/g),
    ];
    expect(bars.at(-1)![1]).toContain("10.12.–16.12.: Google 35, Bing 7");
  });

  it("draws days for 28 days and no legend for one source", async () => {
    const page = await render({
      ...project({
        areas: ["search_performance"],
        area: "search_performance",
        search: {
          ...search,
          sources: ["google"],
          days: search.days.slice(-28),
        },
      }),
      periodDays: 28,
    } as SharePayload);

    expect(page.text).toContain("Klicks pro Tag");
    expect(page.text).not.toContain("Bing");
    expect(page.html.match(/data-bar=/g)).toHaveLength(28);
    /* One area needs no tabs. */
    expect(page.html).not.toContain("<nav");
  });

  it("passes no unknown area on", async () => {
    const page = await render(
      project({
        areas: ["serp_tracking", "onpage"],
        area: "serp_tracking",
        serp: overviewData,
      }),
      { area: "costs" },
    );

    expect(page.$fetch.mock.calls[0]![1]).toMatchObject({ query: undefined });
    expect(page.keys).toEqual([`share:${TOKEN}:`]);
    expect(page.head.title!.value).toBe("SERP Tracking · beispiel-studio.de");
    expect(page.text).toContain("Sichtbarkeit 22,4 %");
  });

  it("shows OnPage", async () => {
    const page = await render(project({ area: "onpage", onpage }), {
      area: "onpage",
    });

    for (const shown of [
      "Stand 21.12.2026",
      "gegenüber 14.12.2026",
      "Lighthouse Mobil · 21.12.2026",
      "Seiten live 64 +3",
      "HTTP-Fehler 2 3 weniger",
      "+6 Punkte",
      "Sitemap-Abdeckung 94 % ±0",
      "Barrierefreiheit 96",
      "Best Practices —",
      "01.12.–03.12.2026",
      "Weiterleitung 3xx · 9",
      "Client-Fehler 4xx · 2",
      "Seite nicht gefunden (404)",
      "2 Seiten",
      "19 URLs · gelesen 21.12.",
      "Abruf fehlgeschlagen · 20.12.",
      "Warnung",
    ]) {
      expect(page.text).toContain(shown);
    }
    expect(page.text.match(/gegenüber/g)).toHaveLength(1);
    expect(page.text).not.toContain("Server-Fehler");
    expect(page.html).toContain("text-orange");
    expect(page.html).toContain("text-red");
  });

  it("says that an area holds no data instead of drawing zeros", async () => {
    const empty = await render(project({ area: "onpage", onpage: noOnpage }), {
      area: "onpage",
    });
    expect(empty.text).toContain("Keine Daten");
    expect(empty.text).not.toContain("Seiten live");

    const none = { value: null, compared: null, previous: null };
    const unconnected = await render(
      project({
        area: "search_performance",
        search: {
          sources: [],
          comparedSources: [],
          positionsFrom: null,
          clicks: none,
          impressions: none,
          ctr: none,
          position: none,
          days: [],
          queries: [],
          pages: [],
          positions: [],
        },
      }),
    );
    expect(unconnected.text).toContain("Keine Daten");
    expect(unconnected.text).not.toContain("Impressionen");
  });

  it("derives the changes from the sources both periods share", async () => {
    const page = await render(
      project({
        area: "search_performance",
        search: {
          ...search,
          comparedSources: ["google"],
          positionsFrom: "2026-10-01",
          clicks: { value: 712, compared: 660, previous: 600 },
          queries: [{ ...search.queries[0]!, comparedClicks: 20 }],
        },
      }),
    );

    for (const shown of [
      "Vergleich: nur Google",
      "712",
      "+10,0 %",
      "Daten ab 01.10.2026",
    ]) {
      expect(page.text).toContain(shown);
    }
    expect(page.text).not.toContain("+18,7 %");
    /* The query's change is 20 against 18, not 29. */
    expect(page.text).toMatch(/fotograf jena\s+29\s+\+2\s/);
  });

  it("names no comparison source when it covers all of them", async () => {
    const page = await render(project({ area: "search_performance", search }));

    expect(page.text).not.toContain("Vergleich: nur");
    expect(page.text).not.toContain("Daten ab");
  });

  it("speaks English", async () => {
    const page = await render(project({ area: "onpage", onpage }), {
      locale: "en",
      area: "onpage",
    });
    expect(page.text).toContain("compared with 14/12/2026");

    expect(page.text).toContain("HTTP errors 2 3 fewer");
    expect(page.text).toContain("Page not found (404)");
    expect(page.text).toContain("read 21/12");
  });
});

describe("/s/[token] when one area of a project link fails", () => {
  const searchPage = project({ area: "search_performance", search });
  const serpPage = project({ area: "serp_tracking", serp: overviewData });

  async function open(route: Route, area?: string) {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const context = await setup(route, { area });
    const root = mount(context.host, () => ({}), context.register);
    await settle();
    const tab = () =>
      findAll(root, (node) => node.tag === "a").find(
        (node) => node.props["aria-current"] === "page",
      );
    const marked = () => tab() && textOf(tab()!);
    const busy = () =>
      findAll(root, (node) => node.props["aria-busy"] !== undefined).filter(
        (node) => node.props["aria-busy"] === true,
      );
    const goTo = async (next: string) => {
      context.query.area = next;
      await settle();
    };
    return { ...context, root, marked, busy, goTo, text: () => textOf(root) };
  }

  it("keeps header and tabs, and shows the error in place", async () => {
    let failing = 503;
    const page = await open((area) =>
      area === "serp_tracking" ? failing : searchPage,
    );

    await page.goTo("serp_tracking");
    expect(page.marked()).toBe("SERP Tracking");
    expect(page.text()).toContain("beispiel-studio.de");
    expect(page.text()).toContain("23.09.–21.12.2026");
    expect(page.text()).toContain("Seite nicht geladen");
    expect(page.text()).not.toContain("fotograf jena 29");
    expect(page.head.title!.value).not.toContain(TOKEN);

    failing = 429;
    click(page.root, "Erneut versuchen");
    await settle();
    expect(page.text()).toContain("Zu viele Aufrufe");
    expect(page.marked()).toBe("SERP Tracking");
  });

  it("shows a loaded tab again without a new answer", async () => {
    let down = false;
    const page = await open((area) =>
      down || area === "serp_tracking" ? 503 : searchPage,
    );

    await page.goTo("serp_tracking");
    down = true;
    await page.goTo("search_performance");
    expect(page.marked()).toBe("Search Performance");
    expect(page.text()).toContain("712");
    expect(page.text()).not.toContain("Seite nicht geladen");
  });

  it("draws the tabs from the error of a first load", async () => {
    const shell = {
      areas: ["search_performance", "serp_tracking"],
      area: "serp_tracking",
      projectDomain: "beispiel-studio.de",
    };
    const failed = { status: 503, data: shell };
    const served = await render(failed, { area: "serp_tracking" });
    expect(served.setResponseStatus).toHaveBeenCalledWith({}, 503);
    expect(tabs(served.html)).toEqual([
      ["search_performance", false],
      ["serp_tracking", true],
    ]);
    expect(served.text).toContain("beispiel-studio.de");
    expect(served.text).toContain("Erneut versuchen");
    expect(served.head.title!.value).toBe("SERP Tracking · beispiel-studio.de");
    expect(served.html).not.toContain(TOKEN);

    const page = await open(
      (area) => (area === "serp_tracking" ? failed : searchPage),
      "serp_tracking",
    );
    await page.goTo("search_performance");
    expect(page.marked()).toBe("Search Performance");
    expect(page.text()).toContain("712");
  });

  it("drops everything once the link is gone", async () => {
    const page = await open((area) =>
      area === "serp_tracking" ? 404 : searchPage,
    );

    await page.goTo("serp_tracking");
    expect(page.text()).toContain("Link nicht verfügbar");
    expect(page.text()).not.toContain("beispiel-studio.de");
    expect(findAll(page.root, (node) => node.tag === "a")).toHaveLength(0);
  });

  it("marks the requested tab at once and dims the old content", async () => {
    let answer: (value: Answer) => void = () => {};
    const page = await open((area) =>
      area === "serp_tracking"
        ? new Promise<Answer>((resolve) => (answer = resolve))
        : searchPage,
    );
    expect(page.busy()).toHaveLength(0);

    await page.goTo("serp_tracking");
    expect(page.marked()).toBe("SERP Tracking");
    expect(page.busy()).toHaveLength(1);
    expect(String(page.busy()[0]!.props.class)).toContain("opacity-50");
    expect(page.text()).toContain("712");

    answer(serpPage);
    await settle();
    expect(page.busy()).toHaveLength(0);
    expect(page.text()).toContain("Sichtbarkeit");
    expect(page.text()).not.toContain("712");
  });
});
