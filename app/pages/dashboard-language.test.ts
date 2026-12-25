/* RANKH-157: the properties page in German and English. The fixtures hold no
   German word, so a German word in the English output is a text of the screen.
   The server sends its activity phrases in German; they are the one German
   input and must come out in English. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { germanLeftovers, renderScreen } from "../test/english-screen";
import { vue } from "../test/load-sfc";

type Locale = "de" | "en";
type State = "ready" | "empty" | "loading" | "failed";

const STATES: State[] = ["ready", "empty", "loading", "failed"];

const DAY_MS = 86_400_000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString();

const card = {
  dailyClicks: [1, 2, 3],
  clicks28: 34686,
  clicksPrevious28: 30860,
  keywords: 312,
  pages: 1284,
  competitors: 5,
};

const PROJECTS = [
  {
    id: "p1",
    name: "Alpha",
    domain: "https://alpha.example/",
    clicks: 10,
    impressions: 100,
    lastSyncAt: daysAgo(0),
    card,
  },
  {
    id: "p2",
    name: "Beta",
    domain: "https://beta.example/",
    clicks: 10,
    impressions: 100,
    lastSyncAt: daysAgo(10),
    card: { ...card, keywords: 1, pages: 1, competitors: 1 },
  },
  {
    id: "p3",
    name: "Gamma",
    domain: "https://gamma.example/",
    clicks: 0,
    impressions: 0,
    lastSyncAt: null,
  },
];

const PHRASES = [
  ["search-console", "Verlauf abgerufen"],
  ["search-console", "Daten aktualisiert"],
  ["serp", "Rankings aktualisiert"],
  ["serp", "Messung fehlgeschlagen"],
  ["onpage", "Seiten erfasst"],
  ["onpage", "Seiten geprüft"],
  ["onpage", "Core Web Vitals gemessen"],
] as const;

const ACTIVITY = {
  items: PHRASES.map(([area, what], index) => ({
    at: "2026-11-29T04:02:00.000Z",
    project: { id: `p${index}`, name: `Alpha ${index}` },
    area,
    what,
  })),
};

const USAGE = { trackedKeywords: 1234, pages: 5678 };

const resource = (state: State, data: unknown, empty: unknown) => ({
  data: vue.ref(
    state === "ready" ? data : state === "empty" ? empty : undefined,
  ),
  status: vue.ref(
    state === "failed" ? "error" : state === "loading" ? "pending" : "success",
  ),
});

/* Imports that need Nuxt to run. */
const STUBS = {
  "~/composables/useProjectData": { PROJECTS_DATA_KEY: "projects" },
  "~/composables/useTeams": {
    useTeams: () => ({ ready: Promise.resolve(), selected: vue.ref(null) }),
  },
};

type Options = { state?: State; query?: Record<string, string> };

const page = (locale: Locale, { state = "ready", query = {} }: Options = {}) =>
  renderScreen(
    locale,
    "app/pages/dashboard.vue",
    {
      useProjectData: async () => {
        /* The list defaults to empty until the request has answered. */
        return {
          projects: vue.ref(state === "ready" ? PROJECTS : []),
          projectsStatus: resource(state, null, null).status,
        };
      },
      useAsyncData: (key: string) =>
        key === "user-usage"
          ? resource(state, USAGE, USAGE)
          : resource(state, ACTIVITY, { items: [] }),
      useLocalePath: () => (to: string) => `/${locale}${to}`,
      useRoute: () => ({ query, params: {} }),
      useRouter: () => ({ replace: async () => {}, push: async () => {} }),
      useNuxtApp: () => ({ $toast: { error: () => {} } }),
      refreshNuxtData: async () => {},
      navigateTo: () => {},
      onMounted: () => {},
    },
    {},
    STUBS,
  );

/* The search field only shows from this many cards on. */
const MANY = Array.from({ length: 8 }, (_, index) => ({
  ...PROJECTS[0]!,
  id: `m${index}`,
  domain: `https://site${index}.example/`,
}));

const manyPage = (locale: Locale) =>
  renderScreen(
    locale,
    "app/pages/dashboard.vue",
    {
      useProjectData: async () => ({
        projects: vue.ref(MANY),
        projectsStatus: vue.ref("success"),
      }),
      useAsyncData: () => resource("loading", null, null),
      useRoute: () => ({ query: {}, params: {} }),
      useRouter: () => ({ replace: async () => {}, push: async () => {} }),
      useNuxtApp: () => ({ $toast: { error: () => {} } }),
      refreshNuxtData: async () => {},
      navigateTo: () => {},
      onMounted: () => {},
    },
    {},
    STUBS,
  );

describe("properties page in English", () => {
  for (const state of STATES) {
    it(`leaves no German text (${state})`, async () => {
      expect(germanLeftovers(await page("en", { state }))).toEqual([]);
    });
  }

  it("leaves no German text with the search field", async () => {
    expect(germanLeftovers(await manyPage("en"))).toEqual([]);
  });

  it("says every fixed text in English", async () => {
    const output = await page("en");
    for (const text of [
      "Properties",
      "Add property",
      "Up to date",
      "Synced 10 days ago",
      "Setup",
      "Clicks, 28 days",
      "34,686",
      "+12.4%",
      "312 keywords",
      "1,284 pages",
      "5 competitors",
      "1 keyword",
      "1 page",
      "1 competitor",
      "The property is set up. Search Console access is still missing",
      "Connect Search Console",
      '"title":"Usage"',
      '"link-label":"Open account"',
      '"primary":"Active tracked keywords"',
      '"primary":"Pages found"',
      '"secondary":"Across all properties"',
      '"value":"1,234"',
      '"value":"5,678"',
      '"title":"Latest activity"',
      '"primary":"29/11/2026 · 05:02"',
      "Alpha 0 · History retrieved",
      "Alpha 1 · Data updated",
      "Alpha 2 · Rankings updated",
      "Alpha 3 · Measurement failed",
      "Alpha 4 · Pages found",
      "Alpha 5 · Pages checked",
      "Alpha 6 · Core Web Vitals measured",
      "The domain must be verified in this account's Search Console.",
      "Property URL",
      "Display name",
      '"placeholder":"Optional, otherwise the domain"',
      "Cancel",
      "Add",
    ]) {
      expect(output).toContain(text);
    }
  });

  it("names the empty list, no activity and the search field", async () => {
    expect(await page("en", { state: "empty" })).toContain(
      "No properties yet.",
    );
    expect(await page("en", { state: "empty" })).toContain("No activity");
    expect(await manyPage("en")).toContain('"label":"Search domain"');
  });

  it("names a loading and a failed list", async () => {
    expect(await page("en", { state: "loading" })).toContain("Loading …");
    expect(await page("en", { state: "failed" })).toContain(
      "Could not be loaded.",
    );
  });

  it("keeps the links in the page's language", async () => {
    const output = await page("en");
    for (const link of [
      '"to":"/en/project/p1"',
      '"to":"/en/project/p3/settings/search-console"',
      '"link-to":"/en/account"',
    ]) {
      expect(output).toContain(link);
    }
    expect(await page("de")).toContain('"link-to":"/de/account"');
  });
});

describe("properties page in German", () => {
  it("keeps the German wording", async () => {
    const output = await page("de");
    for (const text of [
      "Properties",
      "Property hinzufügen",
      "Aktuell",
      "Sync 10 Tage alt",
      "Einrichtung",
      "Klicks, 28 Tage",
      "34.686",
      "+12,4 %",
      "312 Keywords",
      "1.284 Seiten",
      "5 Wettbewerber",
      "Die Property ist angelegt. Es fehlt noch der Zugriff auf die Search Console, danach starten Sync und erster Crawl.",
      "Search Console verbinden",
      '"title":"Verbrauch"',
      '"link-label":"Konto öffnen"',
      '"primary":"Aktive getrackte Keywords"',
      '"primary":"Erfasste Seiten"',
      '"secondary":"Über alle Properties"',
      '"value":"1.234"',
      '"value":"5.678"',
      '"title":"Letzte Aktivität"',
      '"primary":"29.11.2026 · 05:02"',
      "Alpha 0 · Verlauf abgerufen",
      "Alpha 6 · Core Web Vitals gemessen",
      "Die Domain muss in der Search Console dieses Kontos bestätigt sein.",
      "Property-URL",
      "Anzeigename",
      '"placeholder":"Optional, sonst die Domain"',
      "Abbrechen",
      "Hinzufügen",
    ]) {
      expect(output).toContain(text);
    }
  });

  it("names the empty list, no activity and the search field", async () => {
    const empty = await page("de", { state: "empty" });
    expect(empty).toContain("Noch keine Property angelegt.");
    expect(empty).toContain("Keine Aktivität");
    expect(await manyPage("de")).toContain('"label":"Domain suchen"');
  });

  it("names a loading and a failed list", async () => {
    expect(await page("de", { state: "loading" })).toContain("Lädt …");
    expect(await page("de", { state: "failed" })).toContain(
      "Konnte nicht geladen werden.",
    );
  });
});

describe("the page source", () => {
  /* What the browser never prints: comments. */
  const code = readFileSync("app/pages/dashboard.vue", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  it("holds no German text, so no state or error can show one", () => {
    expect(code).not.toMatch(
      /[äöüÄÖÜß]|\b(Bitte|Noch|Keine|Abbrechen|Hinzufügen|konnte)\b/,
    );
  });

  it("formats numbers and dates by the page's language, not a fixed one", () => {
    expect(code).not.toMatch(/de-DE|toLocaleString/);
  });
});
