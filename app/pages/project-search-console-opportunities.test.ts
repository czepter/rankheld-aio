import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { answered, mountChance, renderChance } from "../test/chance-components";
import { germanLeftovers } from "../test/english-screen";
import { findAll } from "../test/mount";
import type { SearchOpportunitiesResponse } from "../../shared/types/search-opportunities";
import type { StrikingDistanceResponse } from "../../shared/types/striking-distance";

const source = readFileSync(
  "app/pages/project/[project]/search-console/opportunities.vue",
  "utf8",
);

const window = { startDate: "2026-11-12", endDate: "2026-12-09" };

const queries = (
  overrides: Partial<StrikingDistanceResponse> = {},
): StrikingDistanceResponse => ({
  rows: [
    {
      id: "kq1",
      serp: null,
      query: "fotograf jena preise",
      impressions: 3200,
      clicks: 88,
      ctr: 2.75,
      position: 6.3,
      bestPage: { url: "https://beispiel.de/preise/", impressions: 2890 },
      change: null,
      score: 94,
      demand: { raw: 3200, percentile: 0.97, weight: 0.5, points: 48 },
      value: {
        raw: 51,
        percentile: 0.94,
        weight: 0.3,
        points: 28,
        basis: "key_events",
      },
      reachability: { raw: 0.86, percentile: 0.86, weight: 0.2, points: 18 },
      valueMissing: false,
      valueMissingReason: null,
    },
  ],
  totalMatches: 63,
  hasProperty: true,
  window,
  comparisonWindow: window,
  windowClamped: false,
  dataThrough: "2026-12-09",
  lastSyncAt: null,
  weights: { demand: 0.5, value: 0.3, reach: 0.2 },
  valueBasis: "key_events",
  analytics: { status: "ok", configured: true, canConnect: true },
  ...overrides,
});

const queryProps = {
  projectId: "p1",
  domain: "beispiel.de",
  listQuery: "country=all",
  filterQuery: "country=all",
  sort: "score",
  country: "all",
  brand: "all",
  hasBrandTerms: false,
  countryOptions: [],
  periodOptions: [],
  period: "28d",
  search: "",
};

const renderQueries = (
  data: StrikingDistanceResponse | null,
  state = "ready",
) => renderChance("ChancesQueries", { ...queryProps, data, state });

describe("Striking Distance, Suchanfragen", () => {
  it("lists a query with its score and the calculation beside it", async () => {
    const html = await renderQueries(queries());

    expect(html).toContain("fotograf jena preise");
    expect(html).toContain("/preise/");
    expect(html).toContain("neu");
    expect(html).toContain("1 von 63 Suchanfragen");
    expect(html).toContain("Mehr laden");
    expect(html).toContain("51 Schlüsselereignisse der Seite");
    expect(html).toContain("mehr als 97 %");
    expect(html).toContain("von 100");
    expect(html).not.toContain("Analytics verbinden");
  });

  it("offers to connect Analytics where it is missing", async () => {
    const data = queries({
      analytics: { status: "missing", configured: true, canConnect: true },
    });
    data.rows[0]!.valueMissingReason = "analytics_not_connected";
    data.rows[0]!.value = {
      raw: null,
      percentile: null,
      weight: 0,
      points: 0,
      basis: null,
    };

    const html = await renderQueries(data);

    expect(html).toContain("Analytics verbinden");
    expect(html).toContain("/project/p1/settings/analytics");
    expect(html).not.toContain("Schlüsselereignisse");
    expect(html).not.toContain("nicht eingeordnet");
  });

  it("asks for a new connection above a list that stays", async () => {
    const html = await renderQueries(
      queries({
        analytics: { status: "reauth", configured: true, canConnect: true },
      }),
    );

    expect(html).toContain("Analytics muss neu verbunden werden.");
    expect(html).toContain("/project/p1/settings/analytics");
    expect(html).toContain("fotograf jena preise");
  });

  it("tells loading, failure and each empty case apart", async () => {
    expect(await renderQueries(null, "loading")).toContain("Lädt …");

    const failed = await renderQueries(null, "failed");
    expect(failed).toContain("Konnte nicht geladen werden");
    expect(failed).toContain("Erneut laden");

    const none = { rows: [], totalMatches: 0 };
    expect(
      await renderQueries(queries({ ...none, hasProperty: false })),
    ).toContain("Keine Search-Console-Property verbunden");
    expect(await renderQueries(queries({ ...none, window: null }))).toContain(
      "Keine Daten im Zeitraum",
    );
    expect(await renderQueries(queries(none))).toContain(
      "Keine Suchanfragen auf Position 5 bis 20",
    );
  });
});

const pages = (
  overrides: Partial<SearchOpportunitiesResponse> = {},
): SearchOpportunitiesResponse => ({
  rows: [
    {
      pageUrl: "https://beispiel.de/hochzeit/",
      pageCuid: null,
      pageTitle: "Hochzeitsfotografie",
      score: 86,
      demand: {
        raw: 12400,
        percentile: 0.91,
        weight: 0.5,
        candidateQueries: 14,
      },
      value: { raw: null, percentile: null, weight: 0.3 },
      reachability: {
        raw: 0.87,
        percentile: 0.85,
        weight: 0.2,
        avgPosition: 6.2,
      },
      valueMissing: true,
      valueMissingReason: "no_landing_page",
      topQueries: [
        {
          query: "hochzeitsfotograf jena",
          impressions: 4820,
          clicks: 214,
          position: 4.9,
        },
      ],
    },
  ],
  total: 1,
  valueBasis: "engagement_rate",
  valueMissingCount: 2,
  window,
  analyticsCoverage: {
    firstDay: "2026-11-20",
    lastDay: "2026-12-09",
    daysWithData: 20,
    windowDays: 28,
  },
  computedAt: "2026-12-10T05:52:00Z",
  weights: { demand: 0.5, value: 0.3, reach: 0.2 },
  analytics: { status: "ok", configured: true, canConnect: true },
  ...overrides,
});

const pageProps = {
  projectId: "p1",
  domain: "beispiel.de",
  search: "",
  mapping: "",
};

const renderPages = (
  data: SearchOpportunitiesResponse | null,
  status = "success",
) =>
  renderChance("ChancesPages", pageProps, {
    "search-console/page-opportunities": answered(data, status),
  });

describe("Striking Distance, Seiten", () => {
  it("lists a page with the calculation, the period and its notes", async () => {
    const html = await renderPages(pages());

    expect(html).toContain("Hochzeitsfotografie");
    expect(html).toContain("28 Tage bis 9. Dez. 2026");
    expect(html).toContain("Stand 10. Dez., 06:52");
    expect(html).toContain("Wert aus Engagement-Rate");
    expect(html).toContain("Analytics hat nur für 20 von 28 Tagen Zahlen.");
    expect(html).toContain("Keine Analytics-Seite zugeordnet");
    expect(html).toContain("nicht eingeordnet");
    expect(html).toContain("2 Seiten ohne Analytics-Zuordnung");
    expect(html).toContain("14 Suchanfragen auf Position 4–20");
    expect(html).toContain("hochzeitsfotograf jena");
    expect(html).toContain("1 von 1 Seiten");
  });

  it("asks for Analytics where none is connected", async () => {
    const html = await renderPages(
      pages({
        rows: [],
        total: 0,
        computedAt: null,
        analytics: { status: "missing", configured: true, canConnect: true },
      }),
    );

    expect(html).toContain("Analytics ist nicht verbunden");
    expect(html).toContain("/project/p1/settings/analytics");
    expect(html).toContain("Zu den Suchanfragen");
  });

  it("waits for the first nightly run, and says when nothing ranks", async () => {
    expect(
      await renderPages(
        pages({ rows: [], total: 0, computedAt: null, window: null }),
      ),
    ).toContain("Erste Berechnung heute Nacht");
    expect(
      await renderPages(pages({ rows: [], total: 0, valueMissingCount: 0 })),
    ).toContain("Keine Seite mit Suchanfragen auf Position 4–20 im Zeitraum");
  });

  it("tells loading from failure", async () => {
    expect(await renderPages(null, "pending")).toContain("Lädt …");
    expect(await renderPages(null, "error")).toContain(
      "Die Liste ist gerade nicht erreichbar.",
    );
  });
});

describe("Striking Distance for a user who may not connect", () => {
  const closed = (status: "ok" | "missing" | "reauth") =>
    queries({ analytics: { status, configured: true, canConnect: false } });

  it("offers no connect link and no reconnect button", async () => {
    const missing = await renderQueries(closed("missing"));
    expect(missing).not.toContain("Analytics verbinden");
    expect(missing).not.toContain("settings/analytics");

    const expired = await renderQueries(closed("reauth"));
    expect(expired).toContain("Der Analytics-Zugriff ist abgelaufen.");
    expect(expired).not.toContain("neu verbunden");
    expect(expired).not.toContain("settings/analytics");
  });

  it("offers no Analytics prompt in the pages list", async () => {
    for (const status of ["missing", "reauth"] as const) {
      const html = await renderPages(
        pages({
          rows: [],
          total: 0,
          computedAt: null,
          analytics: { status, configured: true, canConnect: false },
        }),
      );
      expect(html).not.toContain("settings/analytics");
    }
  });

  it("shows the pages tab only with a connected source", () => {
    expect(source).toContain(
      'route.query.tab === "seiten" && hasPagesTab.value',
    );
    expect(source).toContain(
      "analytics.canConnect.value || analytics.connected.value",
    );
    expect(source).toContain("...(hasPagesTab.value");
  });
});

describe("Striking Distance, Seite", () => {
  it("keeps the three tabs in the URL", () => {
    expect(source).toContain('route.query.tab === "seiten"');
    expect(source).toContain('tab: "seiten"');
    expect(source).toContain('route.query.tab === "serp"');
    expect(source).toContain('tab: "serp"');
  });

  it("applies the 28-day default before the shared filter normalizes", () => {
    expect(source).toMatch(
      /normalizeProjectPerformanceFilters\(\s*withStrikingDistanceDefaultRange\(/,
    );
  });

  it("exports each tab with what is on screen", () => {
    expect(source).toContain('table="striking-distance"');
    expect(source).toContain(':filters="queryExport"');
    expect(source).toContain('table="page-opportunities"');
    expect(source).toContain(':filters="pageExport"');
    expect(source).toContain('table="serp-keywords"');
    expect(source).toContain(':filters="serpExport"');
  });
});

describe("Striking Distance in English", () => {
  /* The fixtures hold German user data; with other words in its place a hit
     is a text of the tab. */
  const english = (data: unknown) =>
    JSON.parse(
      JSON.stringify(data)
        .replaceAll("fotograf jena preise", "photographer prices")
        .replaceAll("hochzeitsfotograf jena", "wedding photographer")
        .replaceAll("Hochzeitsfotografie", "Wedding photography")
        .replaceAll("beispiel.de", "example.com")
        .replaceAll("/preise/", "/pricing/")
        .replaceAll("/hochzeit/", "/wedding/"),
    );

  const inEnglish = (
    name: string,
    props: Record<string, unknown>,
    resources: Record<string, ReturnType<typeof answered>> = {},
  ) => renderChance(name, english(props), resources, "en");

  it("shows the queries tab and its panel", async () => {
    const data = english(queries()) as StrikingDistanceResponse;
    const list = await inEnglish("ChancesQueries", {
      ...queryProps,
      data,
      state: "ready",
    });
    const panel = await inEnglish(
      "ChanceQueryPanel",
      {
        projectId: "p1",
        row: data.rows[0],
        basis: "key_events",
        filterQuery: "country=all",
        domain: "example.com",
      },
      {
        "search-console/opportunities/query": answered({
          positions: [{ date: "2026-12-01", position: 6.3 }],
          pages: [],
          serpPositions: { desktop: null },
        }),
      },
    );

    expect(list).toContain("photographer prices");
    expect(list).toContain("1 of 63");
    expect(list).toContain("3,200");
    expect(germanLeftovers(list)).toEqual([]);
    expect(panel).toContain("6.3");
    expect(germanLeftovers(panel)).toEqual([]);
  });

  it("shows the pages tab and its panel", async () => {
    const data = english(pages()) as SearchOpportunitiesResponse;
    const list = await inEnglish("ChancesPages", pageProps, {
      "search-console/page-opportunities": answered(data),
    });
    const panel = await inEnglish("ChancePagePanel", {
      projectId: "p1",
      row: data.rows[0],
      basis: "engagement_rate",
      domain: "example.com",
    });

    expect(list).toContain("Wedding photography");
    expect(list).toContain("12,400");
    expect(germanLeftovers(list)).toEqual([]);
    expect(panel).toContain("4,820");
    expect(germanLeftovers(panel)).toEqual([]);
  });
});

describe("Striking Distance below 1280 px", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [
      "Suchanfragen",
      () =>
        mountChance("ChancesQueries", {
          ...queryProps,
          data: queries(),
          state: "ready",
        }),
    ],
    [
      "Seiten",
      () =>
        mountChance("ChancesPages", pageProps, {
          "search-console/page-opportunities": answered(pages()),
        }),
    ],
  ])("moves the focus to the panel heading (%s)", async (_tab, mounted) => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    const root = await mounted();
    const heading = findAll(root, (node) => node.tag === "h2")[0]!;
    const focus = vi.fn();
    heading.focus = focus;
    for (const node of findAll(root, (entry) => entry.tag === "div")) {
      Object.assign(node, { scrollIntoView: () => {} });
    }

    const row = findAll(root, (node) => node.tag === "button").find(
      (node) => node.props["aria-current"] === "true",
    )!;
    (row.props.onClick as () => void)();
    await vi.waitFor(() => expect(focus).toHaveBeenCalled());

    expect(heading.props.tabindex).toBe("-1");
  });
});

/* ── SERP tracking in Striking Distance ──────────────────────────────── */

const device = (
  position: number | null,
  change: number | null = null,
  pending = false,
) => ({
  trackedKeywordId: "tk1",
  position,
  previousPosition: null,
  change,
  pending,
});

const serpOf = (desktop: ReturnType<typeof device> | null) => ({
  desktop,
  searchVolume: 880,
  rankingUrl: "https://beispiel.de/preise/",
  fetchFrequency: "high" as const,
  lastMeasuredAt: "2026-12-10T05:52:00Z",
});

const withSerp = (serp: ReturnType<typeof serpOf> | null) => {
  const data = queries();
  data.rows[0]!.serp = serp;
  return data;
};

describe("Striking Distance, SERP heute", () => {
  it("shows the tracked position with its change", async () => {
    const html = await renderQueries(withSerp(serpOf(device(7, 2))));
    expect(html).toContain("SERP heute");
    expect(html).toContain(">7<");
    expect(html).toContain("▲ 2");
    expect(html).not.toContain("Tracken");
  });

  it("says pending for a keyword without a measurement", async () => {
    const html = await renderQueries(
      withSerp(serpOf(device(null, null, true))),
    );
    expect(html).toContain("ausstehend");
  });

  it("offers Tracken with the price only where nothing is tracked", async () => {
    const html = await renderQueries(withSerp(null));
    expect(html).toContain("Tracken");
    expect(html).toContain("0,20 $");
  });
});

const queryPanel = (
  serp: ReturnType<typeof serpOf> | null,
  locale: "de" | "en" = "de",
) => {
  const data = withSerp(serp);
  return renderChance(
    "ChanceQueryPanel",
    {
      projectId: "p1",
      row: data.rows[0],
      filterQuery: "country=all",
      domain: "beispiel.de",
    },
    {
      "search-console/opportunities/query": answered({
        positions: [{ date: "2026-12-01", position: 6.3 }],
        pages: [],
        window,
        country: "all",
        serpPositions: { desktop: null },
      }),
    },
    locale,
  );
};

describe("Striking Distance, Suchanfrage-Panel und Tracking", () => {
  it("offers to track a keyword that nobody tracks", async () => {
    const html = await queryPanel(null);
    expect(html).toContain("nicht getrackt");
    expect(html).toContain("Tracken");
    expect(html).toContain("Erste Messung 0,20 $, danach im Monat etwa 1,20 $");
  });

  it("offers nothing to track when desktop is tracked", async () => {
    const html = await queryPanel(serpOf(device(7, 1)));
    expect(html).not.toContain("Tracken");
    expect(html).not.toContain("Mobil");
    expect(html).not.toContain("Desktop tracken");
    expect(html).toContain("880");
    expect(html).toContain("Keyword öffnen");
  });

  it("never mentions mobile, which is not tracked", async () => {
    const html = await queryPanel(serpOf(device(7)));
    expect(html).not.toContain("Mobil");
  });

  it("is English without German leftovers", async () => {
    const html = await queryPanel(serpOf(device(9)), "en");
    expect(html).toContain("Desktop");
    expect(html).not.toContain("Mobile");
    expect(germanLeftovers(html)).toEqual([]);
  });
});

const facts = (overrides: Record<string, unknown> = {}) => ({
  page: { cuid: "pg1", url: "https://beispiel.de/preise/" },
  onpage: {
    startedAt: "2026-12-10T05:00:00Z",
    title: "Preise Fotograf Jena",
    metaDescription: null,
    h1: "Unsere Preise",
    checked: 12,
    open: [
      { checkId: "title-length", state: "red" },
      { checkId: "meta-description", state: "yellow" },
    ],
  },
  lighthouse: [
    {
      device: "desktop",
      capturedAt: "2026-12-10T05:00:00Z",
      performance: 91.4,
      lcp: 1.84,
      cls: 0.02,
      tbt: 120,
      lcpRating: "good",
      clsRating: "good",
    },
  ],
  googleIndex: {
    checkedAt: "2026-12-11T05:00:00Z",
    indexed: true,
    coverageState: "Submitted and indexed",
    lastCrawlTime: "2026-12-09T05:00:00Z",
  },
  keywords: [
    { id: "tk9", keyword: "fotograf jena preise", position: 7, change: 2 },
  ],
  ...overrides,
});

const factsPanel = (data: unknown, locale: "de" | "en" = "de") =>
  renderChance(
    "ChancePagePanel",
    {
      projectId: "p1",
      row: pages().rows[0],
      basis: "engagement_rate",
      domain: "beispiel.de",
    },
    { "page-facts": answered(data) },
    locale,
  );

describe("Striking Distance, Seiten-Panel mit Seitendaten", () => {
  it("shows audit, Lighthouse, Google index and tracked keywords", async () => {
    const html = await factsPanel(facts());
    expect(html).toContain("Die Seite");
    expect(html).toContain("2 von 12 Checks offen");
    expect(html).toContain("Preise Fotograf Jena");
    expect(html).toContain("Unsere Preise");
    expect(html).toContain("Meta-Beschreibung");
    expect(html).toContain("Score 91");
    expect(html).toContain("1,8 s");
    expect(html).toContain("Gesendet und indexiert");
    expect(html).toContain("fotograf jena preise");
    expect(html).toContain("/project/p1/serp-tracking/rankings/tk9");
  });

  it("says what is missing instead of leaving a gap", async () => {
    const html = await factsPanel(
      facts({ onpage: null, lighthouse: [], googleIndex: null, keywords: [] }),
    );
    expect(html).toContain("Nicht im letzten Audit");
    expect(html).toContain("Nicht gemessen");
    expect(html).toContain("Nicht geprüft");
    expect(html).not.toContain("Getrackt");
  });

  it("is English without German leftovers", async () => {
    const html = await factsPanel(facts(), "en");
    expect(html).toContain("2 of 12 checks open");
    expect(germanLeftovers(html)).toEqual([]);
  });
});

const pagePanel = (tracked: string[] | null) =>
  renderChance(
    "ChancePagePanel",
    {
      projectId: "p1",
      row: pages().rows[0],
      basis: "engagement_rate",
      domain: "beispiel.de",
    },
    tracked
      ? {
          "tracked-keywords": answered({
            keywords: tracked.map((keyword) => ({ keyword, active: true })),
          }),
        }
      : {},
  );

describe("Striking Distance, Seiten-Panel und Tracking", () => {
  it("passes the untracked top queries only, matched like the SERP column", async () => {
    const html = await pagePanel(["  Hochzeitsfotograf   JENA "]);
    expect(html).not.toContain("Keyword tracken");
  });

  it("hides Tracken when every top query is tracked", async () => {
    const html = await pagePanel(["hochzeitsfotograf jena"]);
    expect(html).not.toContain("Keyword tracken");
  });

  it("offers the untracked ones with the price", async () => {
    const html = await pagePanel(["etwas anderes"]);
    expect(html).toContain("Keyword tracken");
    expect(html).toContain("hochzeitsfotograf jena");
    expect(html).toContain("0,20 $");
  });

  it("passes only the untracked ones of several top queries", async () => {
    const row = pages().rows[0]!;
    row.topQueries.push({
      query: "hochzeit jena preise",
      impressions: 900,
      clicks: 20,
      position: 8,
    });
    const html = await renderChance(
      "ChancePagePanel",
      { projectId: "p1", row, basis: "engagement_rate", domain: "beispiel.de" },
      {
        "tracked-keywords": answered({
          keywords: [{ keyword: "Hochzeitsfotograf  Jena", active: true }],
        }),
      },
    );
    expect(html).toContain("Keyword tracken");
    expect(html).toMatch(/<track-dialog>Keyword trackenhochzeit jena preise</);
  });

  it("offers nothing while the tracked list is not known", async () => {
    expect(await pagePanel(null)).not.toContain("Keyword tracken");
  });
});

const serpRow = (over: Record<string, unknown> = {}) => ({
  key: "foto jena|2276|de",
  keyword: "foto jena",
  locationCode: 2276,
  languageCode: "de",
  locationName: "Jena,Thuringia,Germany",
  groupId: null,
  groupName: null,
  desktop: device(7, 2),
  searchVolume: 880,
  bestPosition: 7,
  rankingUrl: "https://beispiel.de/foto/",
  rankingPageId: null,
  fetchFrequency: "high",
  lastMeasuredAt: "2026-12-10T05:52:00Z",
  trend: [9, 8, 7],
  score: 71,
  demand: { raw: 880, percentile: 0.8, weight: 0.5, points: 40 },
  value: { raw: null, percentile: null, weight: 0, points: 0, basis: null },
  reachability: { raw: 0.82, percentile: 0.8, weight: 0.5, points: 31 },
  valueMissing: true,
  valueMissingReason: "analytics_not_connected",
  ...over,
});

const serpList = (data: Record<string, unknown> | null, status = "success") =>
  renderChance(
    "ChancesSerp",
    {
      projectId: "p1",
      domain: "beispiel.de",
      search: "",
      device: "",
      location: "",
      group: "",
      sort: "score",
    },
    {
      "search-console/opportunities/serp-keywords": answered(data, status),
      "search-console/opportunities": answered(queries()),
    },
  );

const serpData = (over: Record<string, unknown> = {}) => ({
  rows: [serpRow()],
  totalMatches: 1,
  trackedTotal: 4,
  locations: [{ code: 2276, name: "Jena,Thuringia,Germany" }],
  groups: [],
  lastMeasuredAt: "2026-12-10T05:52:00Z",
  weights: { demand: 0.7, value: 0, reach: 0.3 },
  valueBasis: null,
  analytics: { status: "missing", configured: false, canConnect: true },
  ...over,
});

describe("Striking Distance, SERP-Keywords", () => {
  it("lists a tracked keyword with volume, desktop position and score", async () => {
    const html = await serpList(serpData());
    expect(html).toContain("foto jena");
    expect(html).toContain("/foto/");
    expect(html).toContain("880");
    expect(html).toContain(">7<");
    expect(html).not.toContain(">9<");
    expect(html).toContain("71");
    expect(html).toContain("1 von 4 getrackten Keywords auf Position 4 bis 20");
  });

  it("explains an empty band and offers tracking where nothing is tracked", async () => {
    expect(await serpList(serpData({ rows: [], totalMatches: 0 }))).toContain(
      "Kein getracktes Keyword auf Position 4 bis 20",
    );
    const empty = await serpList(
      serpData({ rows: [], totalMatches: 0, trackedTotal: 0 }),
    );
    expect(empty).toContain("Noch keine Keywords getrackt");
    expect(empty).toContain("Keywords tracken");
  });

  it("tells failure from loading", async () => {
    expect(await serpList(null, "error")).toContain(
      "Konnte nicht geladen werden",
    );
  });
});
