/* /s/[token]: one request, no way into the app, and every state of the views. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vueuse from "@vueuse/core";

import { loadSfc, renderToString, vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";
import { click, mount, textOf } from "../test/mount";
import * as kpiSelect from "../utils/kpi-select";
import * as rhChart from "../utils/rh-chart";
import * as serpHeadline from "../utils/serp-headline";
import * as shareView from "../utils/share-view";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as localeTag from "~~/shared/utils/locale-tag";
import * as rhDelta from "~~/shared/utils/rh-delta";

import type {
  ShareGroupData,
  ShareKeywordData,
  ShareOverviewData,
  SharePayload,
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
  history: [
    { date: "2026-12-08", position: 11 },
    { date: "2026-12-09", position: 3 },
    { date: "2026-12-10", position: null },
    { date: "2026-12-21", position: 4 },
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
      domain: "mitbewerber-a.de",
      isOwn: false,
    },
    {
      position: 4,
      title: "Unsere Seite",
      url: "https://beispiel-studio.de/hochzeit/",
      domain: "beispiel-studio.de",
      isOwn: true,
    },
  ],
  competitors: [{ domain: "mitbewerber-a.de", position: 1 }],
};

const groupData: ShareGroupData = {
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
      change: -3,
      rankingUrl: "https://beispiel-studio.de/gera/",
      lastMeasuredOn: "2026-12-21",
    },
    {
      keyword: "freie trauung",
      location: "Weimar",
      device: "desktop",
      position: null,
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
  trend: [
    { date: "2026-09-23", visibility: 14.2, averagePosition: 16.7 },
    { date: "2026-11-04", visibility: null, averagePosition: null },
    { date: "2026-12-21", visibility: 22.4, averagePosition: 14.1 },
  ],
  changes: { visibility: 8.2, averagePosition: -2.6, top3: 3, top10: 7 },
  distribution: { current: bucket, previous: { ...bucket, top1: 0 } },
  counts: { keywordCount: 64, rankingCount: 60, top3: 9, top10: 30 },
  winners: [{ keyword: "fotograf jena", position: 6, change: 8 }],
  losers: [{ keyword: "passbilder jena", position: null, change: -5 }],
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

async function setup(
  answer: SharePayload | number,
  { locale = "de" }: { locale?: "de" | "en" } = {},
) {
  const t = locale === "de" ? germanT : englishT;
  const $fetch = vi.fn(async (_url: string, _options?: unknown) => {
    if (typeof answer === "number") {
      throw Object.assign(new Error("refused"), { statusCode: answer });
    }
    return answer;
  });
  const setResponseStatus = vi.fn();
  const head: { title?: { value: string }; robots?: string } = {};
  const keys: string[] = [];

  const globals = {
    computed: vue.computed,
    ref: vue.ref,
    useTemplateRef: vue.useTemplateRef,
    onMounted: vue.onMounted,
    onUpdated: vue.onUpdated,
    onBeforeUnmount: vue.onBeforeUnmount,
    definePageMeta: () => {},
    useRoute: () => ({ params: { token: TOKEN } }),
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useRequestHeaders: () => ({ "x-forwarded-for": "203.0.113.7" }),
    useRequestEvent: () => ({}),
    setResponseStatus,
    useHead: (input: { title: { value: string } }) => {
      head.title = input.title;
    },
    useSeoMeta: (input: { robots: string }) => {
      head.robots = input.robots;
    },
    useAsyncData: async (key: string, handler: () => Promise<unknown>) => {
      keys.push(key);
      const data = vue.ref(await handler());
      return {
        data,
        status: vue.ref("success"),
        refresh: async () => {
          data.value = await handler();
        },
      };
    },
    $fetch,
  };
  const modules = {
    "~/utils/share-view": shareView,
    "~/utils/rh-chart": rhChart,
    "~/utils/serp-headline": serpHeadline,
    "~/utils/kpi-select": kpiSelect,
    "~~/shared/utils/rh-delta": rhDelta,
    "~~/shared/utils/locale-tag": localeTag,
    "~~/shared/utils/detail-format": detailFormat,
    "@vueuse/core": vueuse,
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
    RhMeter: "rh/RhMeter",
    RhSegmented: "rh/RhSegmented",
    ShareChange: "share/ShareChange",
    ShareGroupView: "share/ShareGroupView",
    ShareHeading: "share/ShareHeading",
    ShareKeywordView: "share/ShareKeywordView",
    ShareMovers: "share/ShareMovers",
    ShareOverviewView: "share/ShareOverviewView",
  };
  const components: Record<string, unknown> = {
    AppBrandMark: pass("p"),
    Button: pass("button"),
    NuxtLink: pass("a"),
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
  return { $fetch, setResponseStatus, head, keys, host, register };
}

/** The server's render, as HTML and as the text a reader sees. */
async function render(
  answer: SharePayload | number,
  options: { locale?: "de" | "en" } = {},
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
        competitors: [],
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
        history: [{ date: "2026-11-25", position: null }],
      },
    });

    expect(page.text).toContain("Beste Position — Rankende Seite");
    expect(page.text).toContain("Nicht in den Top 100");
    expect(page.text).not.toContain("Keine Messung in diesem Zeitraum");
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

  /** The change line of each tile: its text and its colour. */
  const changeLines = (html: string) =>
    [...html.matchAll(/<[^>]*data-kpi-change[^>]*>([^<]*)</g)].map((match) => [
      match[1]!.trim(),
      /text-(green|red|fg-3)/.exec(match[0])?.[1],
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
      ["±0", "fg-3"],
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
          rankingCount: null,
          top3: null,
          top10: null,
        },
        winners: [],
        losers: [],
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

  it("speaks English under the English address", async () => {
    const page = await render(overview, { locale: "en" });

    expectClosed(page);
    expect(page.text).toContain("+8.2 points");
    expect(page.text).toContain("Positions 1–3");
    expect(page.text).toContain("Visibility compared");
    expect(page.text).toContain("22.4%");
  });
});
