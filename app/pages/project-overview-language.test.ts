/* RANKH-122: the property overview and the account security and session pages
   in German and English. Every child is a stub that prints what it was handed,
   so the output holds each text of the screen. The fixtures hold no German
   word, so a German word in the English output is a text of the page. */
import { describe, expect, it } from "vitest";

import { germanLeftovers, renderScreen } from "../test/english-screen";
import { vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";

type Locale = "de" | "en";

const PAGE = "app/pages/project/[project]/index.vue";
const CLICKS = "app/components/app/OverviewClicksCard.vue";
const POSITION = "app/components/app/OverviewPositionCard.vue";

/* Words of the overview that `germanLeftovers` does not know. */
const OVERVIEW_GERMAN =
  /\b(Notiz(en)?|Gewinner|Verlierer|Bewegungen|Quellen|Stand|Tag|Datum|Eigene|Durchschnittliche|Typ|Platz|Positionen|erfasst|Messungen|Fehler|gut|Verbinden|Öffnen|gegen|zusammen|Projekt|Vorfall|Maßnahme|Sitzung(en)?|Sicherheit|Angemeldet)\b/g;

const leftovers = (output: string) => [
  ...germanLeftovers(output),
  ...[...output.matchAll(OVERVIEW_GERMAN)].map((found) =>
    output.slice(Math.max(0, found.index - 40), found.index + 40),
  ),
];

/* ── Fixtures ──────────────────────────────────────────────────────────── */

const gscDay = (date: string, clicks: number) => ({
  date,
  clicks,
  impressions: clicks * 20,
  ctr: 0.05,
  position: 8.2,
});

const searchConsole = {
  totalClicks: 1234,
  totalImpressions: 56_789,
  avgCtr: 0.0217,
  avgPosition: 8.4,
  clicksDeltaPercent: 12.4,
  impressionsDeltaPercent: -8.1,
  ctrDeltaPoints: 0.1,
  positionDelta: -0.8,
  trend: [gscDay("2026-12-01", 40), gscDay("2026-12-02", 44)],
};

const serpDay = (date: string, count: number) => ({
  date,
  trackedCount: 120,
  top1: count,
  top3: count + 2,
  top10: count + 5,
  pagesTop10: count + 1,
});

const serpTrend = [
  serpDay("2026-12-01", 10),
  serpDay("2026-12-08", 12),
  serpDay("2026-12-15", 13),
];

const onpage = {
  trend: [
    { date: "2026-12-08", pagesLive: 1266 },
    { date: "2026-12-15", pagesLive: 1284 },
  ],
  summary: {
    pagesLive: 1284,
    pagesPending: 4,
    pagesUnreachable: 0,
    httpErrors: 29,
    cwvGoodPct: 71,
    sitemapCoveragePct: 94.5,
  },
  deltas: { pagesLive: 18, httpErrors: 10, cwvGoodPct: 3 },
  measuredOn: "2026-12-15",
};

const mover = (source: string, delta: number, extra = {}) => ({
  key: `${source}:${delta}`,
  source,
  label: source === "onpage" ? "https://example.com/pricing" : "wedding",
  delta,
  unit: "",
  current: "",
  before: 9,
  after: 9 - delta,
  path: null,
  ...extra,
});

const movers = [
  mover("gsc", 2.5),
  mover("serp", 3, { before: 8, after: 5, measuredOn: "2026-12-15" }),
  mover("serp", -1, { before: 4, after: 5, measuredOn: "2026-12-15" }),
  mover("onpage", 1.2, { before: 2.1, after: 3.3 }),
];

const boardSeries = (domain: string, own: boolean) => ({
  domain,
  own,
  points: [
    { date: "2026-12-01", visibility: 10, avgPosition: 6.5, coverage: 1 },
    { date: "2026-12-02", visibility: 11, avgPosition: 6.1, coverage: 1 },
  ],
});

const board = {
  ownDomain: "example.com",
  series: [boardSeries("example.com", true), boardSeries("rival.com", false)],
  ranking: [
    { domain: "example.com", label: null, own: true },
    { domain: "rival.com", label: null, own: false },
  ],
};

const notes = [
  {
    id: "n1",
    date: "2026-12-01",
    note: "New pricing page\nPrices and FAQ",
    keywords: [],
    pages: [],
    kind: "measure",
    createdAt: "2026-12-01T10:00:00Z",
  },
  {
    id: "n2",
    date: "2026-11-20",
    note: "Server outage",
    keywords: [],
    pages: [],
    kind: "incident",
    createdAt: "2026-11-20T10:00:00Z",
  },
];

/* ── The page ──────────────────────────────────────────────────────────── */

type Scenario = {
  /** What each request answers; `null` lets it fail. */
  data: Record<string, unknown>;
  failed?: boolean;
  gscConnected?: boolean;
  serpStatus?: string;
  gscQuery?: string;
};

const answered = (data: unknown, failed = false) => ({
  data: vue.ref(data),
  status: vue.ref(failed ? "error" : "success"),
  error: vue.ref(failed ? new Error("offline") : null),
  refresh: async () => {},
});

const FALLBACK: Record<string, unknown> = {
  overview: null,
  "onpage-trend": { trend: [], summary: null, deltas: {}, measuredOn: null },
  movers: { movers: [] },
  "competitors/board": null,
  annotations: { annotations: [] },
  "annotations/timeline": null,
};

async function renderPage(
  locale: Locale,
  scenario: Scenario,
  extra: Record<string, unknown> = {},
) {
  let title = "";
  const output = await renderScreen(locale, PAGE, {
    useRoute: () => ({
      params: { project: "c1" },
      query: scenario.gscQuery ? { gsc: scenario.gscQuery } : {},
    }),
    useProjectData: async () => ({
      projects: vue.ref([{ id: "c1", name: null, domain: "example.com" }]),
    }),
    createError: (error: unknown) => error,
    useHead: (head: { title: () => string }) => {
      title = head.title();
    },
    useProjectDataFreshness: async () => ({
      data: vue.ref({
        gscConnected: scenario.gscConnected ?? true,
        gscDataThrough: "2026-12-02",
      }),
    }),
    useRequestHeaders: () => ({}),
    useAsyncData: async (key: string) => {
      const resource = key.split(":")[2]!;
      return scenario.failed
        ? answered(FALLBACK[resource], true)
        : answered(scenario.data[resource] ?? FALLBACK[resource]);
    },
    $fetch: async () => null,
    useSerpTrend: () => ({
      data: vue.ref({
        trend: scenario.failed ? [] : (serpTrendOf(scenario) ?? []),
      }),
      status: vue.ref(
        scenario.serpStatus ?? (scenario.failed ? "error" : "success"),
      ),
    }),
    useBingStatus: () => ({ data: vue.ref(null) }),
    useSearchPerformanceOverview: () => ({
      data: vue.ref(null),
      error: vue.ref(null),
    }),
    navigateTo: () => {},
    ...extra,
  });
  /* The tab title is handed to `useHead`, not printed. */
  return `${title} ${output}`;
}

const serpTrendOf = (scenario: Scenario) =>
  scenario.data.serp as unknown[] | undefined;

const WITH_DATA: Scenario = {
  data: {
    overview: searchConsole,
    "onpage-trend": onpage,
    movers: { movers },
    "competitors/board": board,
    annotations: { annotations: notes },
    serp: serpTrend,
  },
};

const SCENARIOS: Record<string, Scenario> = {
  "with data": WITH_DATA,
  "without data": { data: { overview: { ...searchConsole, trend: [] } } },
  "without Search Console": { data: {}, gscConnected: false },
  "while loading": { data: {}, serpStatus: "pending" },
  "after failed requests": { data: {}, failed: true },
  "right after connecting Search Console": { data: {}, gscQuery: "connected" },
  "without a refresh token": { data: {}, gscQuery: "missing-refresh-token" },
  "with another connection status": { data: {}, gscQuery: "denied" },
};

describe("property overview in English", () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(`leaves no German text ${name}`, async () => {
      const output = await renderPage("en", scenario);
      expect(leftovers(output)).toEqual([]);
    });
  }

  it("names the cards, lists and states in English", async () => {
    const full = await renderPage("en", WITH_DATA);
    for (const text of [
      '"title":"Overview"',
      '"title":"Search Performance"',
      '"title":"SERP Tracking"',
      '"title":"OnPage"',
      "Breakdown",
      '"title":"Top winners"',
      '"title":"Top losers"',
      "all sources",
      '"title":"Latest notes"',
      '"link-label":"Open notes"',
      "Type: ",
      "Action",
      "Incident",
      "Mark ",
      '"label":"Keywords in top 3"',
      '"label":"Pages in top 10"',
      '"label":"Live pages"',
      '"label":"HTTP errors"',
      "120 keywords, As of",
      " vs. ",
      "Search Console · Position",
      "+3 places",
      "−1 place",
      "+2,5 positions",
      "LCP 2,1 s → 3,3 s",
    ]) {
      expect(full).toContain(text);
    }

    const empty = await renderPage("en", SCENARIOS["without data"]!);
    expect(empty).toContain("No data.");
    expect(empty).toContain("No comparable measurements.");
    expect(empty).toContain("Open keywords");
    expect(empty).toContain("No movements.");
    expect(empty).toContain("No notes yet.");
    expect(empty).toContain("Add note");
    expect(empty).toContain("No pages recorded.");
    expect(empty).toContain("example.com");

    expect(
      await renderPage("en", SCENARIOS["without Search Console"]!),
    ).toMatch(
      /Search Console is not connected\. .*settings\/search-console[^}]*\}Connect</,
    );
    expect(await renderPage("en", SCENARIOS["while loading"]!)).toContain(
      "Loading …",
    );
    expect(
      await renderPage("en", SCENARIOS["after failed requests"]!),
    ).toContain("Could not be loaded.");
  });

  it("keeps every link of the page under /en", async () => {
    const output = await renderPage("en", WITH_DATA, {
      useLocalePath: () => (to: string) => `/en${to}`,
    });
    const links = [...output.matchAll(/"(?:to|link-to)":"([^"]*)"/g)].map(
      (found) => found[1]!,
    );
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((link) => !link.startsWith("/en/"))).toEqual([]);
  });
});

describe("property overview in German", () => {
  /* The wording before RANKH-122, word for word. */
  it("keeps its wording with data", async () => {
    const output = await renderPage("de", WITH_DATA);
    for (const text of [
      '"title":"Übersicht"',
      '"label":"Notiz"',
      "Notiz",
      '"title":"Search Performance"',
      '"title":"SERP Tracking"',
      '"title":"OnPage"',
      "Öffnen",
      "Aufschlüsselung",
      '"title":"Top-Gewinner"',
      '"title":"Top-Verlierer"',
      ", alle Quellen",
      '"title":"Letzte Notizen"',
      '"link-label":"Notizen öffnen"',
      "Typ: ",
      "Maßnahme",
      "Vorfall",
      "Marke ",
      " gegenüber ",
      '"label":"Keywords Top 1"',
      '"label":"Keywords Top 3"',
      '"label":"Keywords Top 10"',
      '"label":"Seiten in Top 10"',
      '"label":"Seiten live"',
      '"label":"HTTP-Fehler"',
      '"label":"CWV gut"',
      '"label":"Sitemap-Abdeckung"',
      "120 Keywords, Stand ",
      "Search Console · Position 9,0 → 6,5",
      "SERP Tracking · Position 8 → 5",
      "+3 Plätze",
      "−1 Platz",
      "+2,5 Positionen",
      "OnPage · LCP 2,1 s → 3,3 s",
    ]) {
      expect(output).toContain(text);
    }
  });

  it("keeps its wording without data and in the other states", async () => {
    const empty = await renderPage("de", SCENARIOS["without data"]!);
    for (const text of [
      "Keine Daten.",
      "Keine vergleichbaren Messungen.",
      "Keywords öffnen",
      "Keine Bewegungen.",
      "Noch keine Notizen.",
      "Notiz anlegen",
      "Keine Seiten erfasst.",
      '"subtitle":"Gegenüber letzter Woche"',
    ]) {
      expect(empty).toContain(text);
    }
    expect(
      await renderPage("de", SCENARIOS["without Search Console"]!),
    ).toMatch(
      /Search Console nicht verbunden\. .*settings\/search-console[^}]*\}Verbinden</,
    );
    expect(await renderPage("de", SCENARIOS["while loading"]!)).toContain(
      "Lädt …",
    );
    expect(
      await renderPage("de", SCENARIOS["after failed requests"]!),
    ).toContain("Konnte nicht geladen werden.");
    expect(
      await renderPage("de", SCENARIOS["without a refresh token"]!),
    ).toContain(
      "Google hat keinen Refresh Token geliefert. Bitte starte die Verbindung erneut.",
    );
    expect(
      await renderPage(
        "de",
        SCENARIOS["right after connecting Search Console"]!,
      ),
    ).toContain("Property verbunden. Der Sync läuft.");
    expect(
      await renderPage("de", SCENARIOS["with another connection status"]!),
    ).toContain("GSC-Status: denied");
  });
});

/* ── The two charts ────────────────────────────────────────────────────── */

const window = { startDate: "2026-12-01", endDate: "2026-12-02" };

/* The table shows only after the toggle; starting there renders it. */
const startOnTable = {
  ref: (value: unknown) => vue.ref(value === "chart" ? "table" : value),
};

const clicksCard = (locale: Locale, props = {}, globals = {}) =>
  renderScreen(locale, CLICKS, globals, {
    trend: searchConsole.trend,
    window,
    marks: [],
    connected: true,
    queriesPath: "/project/c1/search-console/queries",
    ...props,
  });

const positionCard = (locale: Locale, props = {}, globals = {}) =>
  renderScreen(locale, POSITION, globals, {
    board,
    window,
    marks: [],
    competitorsPath: "/project/c1/serp-tracking/competitors",
    keywordsPath: "/project/c1/serp-tracking/keywords",
    ...props,
  });

const CARD_STATES: Array<[string, Record<string, unknown>, object]> = [
  ["as a chart", {}, {}],
  ["as a table", {}, startOnTable],
];

describe("overview charts in English", () => {
  for (const [name, props, globals] of CARD_STATES) {
    it(`leaves no German text in the clicks card ${name}`, async () => {
      expect(leftovers(await clicksCard("en", props, globals))).toEqual([]);
    });
    it(`leaves no German text in the position card ${name}`, async () => {
      expect(leftovers(await positionCard("en", props, globals))).toEqual([]);
    });
  }

  it("leaves no German text in the empty and failed states", async () => {
    for (const output of [
      await clicksCard("en", { trend: [] }),
      await clicksCard("en", { trend: [], failed: true }),
      await clicksCard("en", { trend: [], connected: false }),
      await positionCard("en", { board: null }),
      await positionCard("en", { board: { ...board, series: [] } }),
      await positionCard("en", {
        board: {
          ...board,
          series: [{ domain: "example.com", own: true, points: [] }],
        },
      }),
    ]) {
      expect(leftovers(output)).toEqual([]);
    }
  });

  it("names the charts, their summaries and tables in English", async () => {
    const clicks = await clicksCard("en");
    expect(clicks).toContain('"title":"Clicks per day"');
    expect(clicks).toContain('"unit":"clicks","no-data":"no data"');
    expect(clicks).toContain("Clicks per day from ");
    expect(clicks).toContain(", 84 in total");
    expect(clicks).toContain('"chart-label":"Chart","table-label":"Table"');

    const clicksTable = await clicksCard("en", {}, startOnTable);
    expect(clicksTable).toContain("Clicks per day as a table");
    expect(clicksTable).toContain("Day");
    expect(clicksTable).toContain("Impressions");

    const position = await positionCard("en");
    expect(position).toContain('"title":"Avg. position"');
    expect(position).toContain(", against rival.com");
    expect(position).toContain("Average position from ");
    expect(position).toContain("example.com and rival.com");
    expect(position).toContain("Open competitors");

    const positionTable = await positionCard("en", {}, startOnTable);
    expect(positionTable).toContain("Avg. position as a table");
    expect(positionTable).toContain("Date");

    expect(
      await positionCard("en", { board: { ...board, series: [] } }),
    ).toMatch(/No tracked keywords\. <div>[^<]*Open keywords/);
  });
});

describe("overview charts in German", () => {
  it("keep their wording", async () => {
    const clicks = await clicksCard("de");
    expect(clicks).toContain('"title":"Klicks pro Tag"');
    expect(clicks).toContain('"unit":"Klicks","no-data":"keine Daten"');
    expect(clicks).toMatch(/Klicks pro Tag vom \S+ bis \S+, zusammen 84/);
    expect(clicks).toContain("Suchanfragen öffnen");
    expect(clicks).toContain(
      '"chart-label":"Diagramm","table-label":"Tabelle"',
    );

    const clicksTable = await clicksCard("de", {}, startOnTable);
    expect(clicksTable).toContain("Klicks pro Tag als Tabelle");
    for (const column of ["Tag", "Klicks", "Impressionen", "CTR"]) {
      expect(clicksTable).toMatch(
        new RegExp(`<th[^>]*>\\s?${column}\\s?</th>`),
      );
    }

    expect(await clicksCard("de", { trend: [], connected: false })).toContain(
      "Search Console nicht verbunden.",
    );
    expect(await clicksCard("de", { trend: [], failed: true })).toContain(
      "Konnte nicht geladen werden.",
    );

    const position = await positionCard("de");
    expect(position).toContain('"title":"Ø Position"');
    expect(position).toContain(", gegen rival.com");
    expect(position).toMatch(
      /Durchschnittliche Position vom \S+ bis \S+: example\.com und rival\.com/,
    );
    expect(position).toContain("Wettbewerber öffnen");

    const positionTable = await positionCard("de", {}, startOnTable);
    expect(positionTable).toContain("Ø Position als Tabelle");
    expect(positionTable).toMatch(/<th>\s?Datum\s?<\/th>/);

    expect(
      await positionCard("de", { board: { ...board, series: [] } }),
    ).toMatch(/Keine getrackten Keywords\. <div>[^<]*Keywords öffnen/);
  });
});

/* ── Account → Security and Sessions ───────────────────────────────────── */

async function accountPage(locale: Locale, name: "security" | "sessions") {
  let meta: { title?: string } = {};
  const output = await renderScreen(locale, `app/pages/account/${name}.vue`, {
    definePageMeta: (value: { title?: string }) => {
      meta = value;
    },
    useAuth: () => ({
      client: {},
      user: vue.ref({ email: "ada@example.com" }),
      signOut: async () => {},
    }),
    useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
    useRouter: () => ({ push: async () => {} }),
    toTypedSchema: (schema: unknown) => schema,
    useForm: () => ({
      handleSubmit: (run: unknown) => run,
      resetForm: () => {},
    }),
  });
  /* app.vue translates a meta title that is a key. */
  const t = locale === "en" ? englishT : germanT;
  return { output, tabTitle: t(meta.title ?? "") };
}

describe("account security and sessions pages", () => {
  it("are titled Sicherheit and Sitzungen in German", async () => {
    const security = await accountPage("de", "security");
    expect(security.output).toContain('"title":"Sicherheit"');
    expect(security.tabTitle).toBe("Sicherheitseinstellungen");

    const sessions = await accountPage("de", "sessions");
    expect(sessions.output).toContain('"title":"Sitzungen"');
    expect(sessions.output).toContain("Aktuelle Sitzung");
    expect(sessions.output).toContain("Angemeldet als");
    expect(sessions.tabTitle).toBe("Sitzungseinstellungen");
  });

  it("are titled Security and Sessions in English", async () => {
    const security = await accountPage("en", "security");
    expect(security.output).toContain('"title":"Security"');
    expect(security.tabTitle).toBe("Security settings");
    expect(leftovers(security.output)).toEqual([]);

    const sessions = await accountPage("en", "sessions");
    expect(sessions.output).toContain('"title":"Sessions"');
    expect(sessions.output).toContain("Current session");
    expect(sessions.output).toContain("Signed in as");
    expect(sessions.tabTitle).toBe("Session settings");
    expect(leftovers(sessions.output)).toEqual([]);
  });
});
