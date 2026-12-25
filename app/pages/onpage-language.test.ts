/* RANKH-154: the OnPage events, the page list, the tab titles of every page
   and the 404 of a property, in German and English. The fixtures hold no
   German word, so a German word in the English output is a text of the
   screen. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { germanLeftovers, renderScreen } from "../test/english-screen";
import { vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";

type Locale = "de" | "en";
type State = "ready" | "failed" | "loading" | "empty";

/* Words of these screens that `germanLeftovers` does not know. */
const MORE_GERMAN =
  /\b(Ereignisse|Ereignis|Zeitraum|Letzte|Alle|Art|Seitengruppe|Zeit|Mehr|laden|Schwere|filtern|Erfassung|Statuswechsel|Brotkrumen|Lädt|Konnte|Weitergeleitet|Ausstehend|Erreichbarkeit|Seiten|Projekt)\b/g;

const leftovers = (output: string) => [
  ...germanLeftovers(output),
  ...[...output.matchAll(MORE_GERMAN)].map((found) =>
    output.slice(Math.max(0, found.index - 40), found.index + 40),
  ),
];

const resource = (state: State, data: unknown, empty: unknown) => ({
  data: vue.ref(
    state === "ready" ? data : state === "empty" ? empty : undefined,
  ),
  status: vue.ref(
    state === "failed" ? "error" : state === "loading" ? "pending" : "success",
  ),
  error: vue.ref(state === "failed" ? new Error("offline") : null),
  refresh: async () => {},
});

const STATES: State[] = ["ready", "empty", "loading", "failed"];

/* ── Events ────────────────────────────────────────────────────────────── */

const counts = (total: number) => ({
  total,
  err: total,
  warn: 0,
  info: 0,
  recoveries: 0,
  pages: total,
  sitemaps: 0,
});

const row = (id: string) => ({
  id,
  kind: "status-changed",
  category: "reachability",
  severity: "err",
  recovery: false,
  at: "2026-11-29T03:31:00.000Z",
  count: 1,
  pageCuid: "p1",
  sitemapCuid: null,
  url: "https://example.com/blog",
  data: { statusFrom: "200", statusTo: "404" },
});

const EVENTS = {
  ready: {
    days: 7,
    events: [row("e1")],
    counts: counts(1),
    previousCounts: counts(0),
    groups: [{ cuid: "g1", name: "Blog" }],
    truncated: true,
    earliestDataDate: new Date().toISOString().slice(0, 10),
  },
  empty: {
    days: 7,
    events: [],
    counts: counts(0),
    previousCounts: counts(0),
    groups: [],
    truncated: false,
    earliestDataDate: null,
  },
};

const eventsPage = (locale: Locale, state: State) => {
  let meta: { title?: string } = {};
  return renderScreen(
    locale,
    "app/pages/project/[project]/onpage/events/index.vue",
    {
      definePageMeta: (value: { title?: string }) => {
        meta = value;
      },
      useRoute: () => ({ params: { project: "c1" }, query: {} }),
      useProjectData: async () => ({
        projects: vue.ref([{ id: "c1", domain: "example.com" }]),
      }),
      useSectionResource: () => resource(state, EVENTS.ready, EVENTS.empty),
    },
  ).then((output) => `${meta.title ?? ""} ${output}`);
};

describe("OnPage events page", () => {
  for (const state of STATES) {
    it(`leaves no German text in English (${state})`, async () => {
      const output = await eventsPage("en", state);
      expect(leftovers(output)).toEqual([]);
      expect(output).not.toContain("onpageEvents.");
    });
  }

  it("sees German text when there is some", async () => {
    expect(leftovers(await eventsPage("de", "ready")).length).toBeGreaterThan(
      5,
    );
  });

  it("says what it holds in English", async () => {
    const output = await eventsPage("en", "ready");
    for (const text of [
      '"label":"Last 7 days"',
      '"label":"Filter by severity"',
      '"label":"Type"',
      '"label":"Page group"',
      '"label":"Filter URL or sitemap …"',
      "Time of the check",
      "1 of 1 events",
      "The timeline starts on",
      "Status changes of a page within 24 hours appear in one row.",
      "The newest 1,000 events are loaded",
      'aria-label="Breadcrumbs"',
      "Export",
    ]) {
      expect(output).toContain(text);
    }
    const empty = await eventsPage("en", "empty");
    expect(empty).toContain("No events in the last 7 days.");
    expect(await eventsPage("en", "loading")).toContain("Loading …");
    expect(await eventsPage("en", "failed")).toContain("Could not be loaded.");
  });

  it("keeps the German wording", async () => {
    const output = await eventsPage("de", "ready");
    for (const text of [
      "Ereignisse",
      '"label":"Letzte 7 Tage"',
      '"label":"Nach Schwere filtern"',
      '"label":"Art"',
      '"label":"Seitengruppe"',
      '"label":"URL oder Sitemap filtern …"',
      "Zeit des Checks",
      "1 von 1 Ereignissen",
      "Die Zeitleiste beginnt am",
      "Statuswechsel einer Seite innerhalb von 24 Stunden stehen in einer Zeile.",
      "Geladen sind die neuesten 1.000 Ereignisse; die Zahlen oben zählen alle.",
      'aria-label="Brotkrumen"',
    ]) {
      expect(output).toContain(text);
    }
    expect(await eventsPage("de", "empty")).toContain(
      "Keine Ereignisse in den letzten 7 Tagen.",
    );
    expect(await eventsPage("de", "loading")).toContain("Lädt …");
    expect(await eventsPage("de", "failed")).toContain(
      "Konnte nicht geladen werden.",
    );
  });
});

/* ── One event row ─────────────────────────────────────────────────────── */

const sitemapRow = {
  ...row("s1"),
  kind: "sitemap-changed",
  category: "sitemaps",
  severity: "info",
  pageCuid: null,
  sitemapCuid: "m1",
  url: "https://example.com/sitemap.xml",
  data: {
    added: 30,
    removed: 12,
    total: 900,
    addedUrls: ["https://example.com/a"],
    removedUrls: ["https://example.com/b"],
  },
};

const eventRow = (locale: Locale, event: unknown, open = false) =>
  renderScreen(
    locale,
    "app/components/app/OnpageEventRow.vue",
    {
      /* The first `ref(false)` of the row is whether its URLs are shown. */
      ref: (value: unknown) => vue.ref(value === false && open ? true : value),
    },
    { event, projectId: "c1", domain: "example.com" },
  );

describe("OnPage event row", () => {
  it("leaves no German text in English", async () => {
    for (const event of [row("e1"), sitemapRow]) {
      for (const open of [false, true]) {
        const output = await eventRow("en", event, open);
        expect(leftovers(output)).toEqual([]);
        expect(output).not.toContain("onpageEvents.");
      }
    }
  });

  it("words the controls of a sitemap change", async () => {
    const closed = await eventRow("en", sitemapRow);
    expect(closed).toContain("Show URLs");
    expect(closed).toContain('aria-label="Notice"');
    expect(closed).toContain("Sitemap changed");
    const open = await eventRow("en", sitemapRow, true);
    expect(open).toContain("Collapse");
    expect(open).toContain("… 29 more new URLs · … 11 more removed URLs");
    const german = await eventRow("de", sitemapRow, true);
    expect(german).toContain("Einklappen");
    expect(german).toContain(
      "… 29 weitere neue URLs · … 11 weitere entfernte URLs",
    );
    expect(await eventRow("de", sitemapRow)).toContain("URLs zeigen");
    expect(await eventRow("de", row("e1"))).toContain('aria-label="Fehler"');
  });
});

/* ── Page list ─────────────────────────────────────────────────────────── */

const technicalPage = (id: string, statusCode: number) => ({
  id,
  url: `https://example.com/${id}`,
  title: null,
  statusCode,
  clicks: 3,
  lifecycleState: "existing",
  cwvStatus: null,
  inSitemap: true,
  sitemapState: "listed",
});

const PAGES = {
  pages: [technicalPage("a", 200), technicalPage("b", 404)],
  summary: {
    existing: 1,
    pending: 1,
    redirected: 0,
    virtual: 0,
    httpStatusDistribution: {
      "2xx": 1,
      "3xx": 0,
      "4xx": 1,
      "5xx": 0,
      unknown: 0,
    },
  },
};
const NO_PAGES = {
  pages: [],
  summary: {
    existing: 0,
    pending: 0,
    redirected: 0,
    virtual: 0,
    httpStatusDistribution: {
      "2xx": 0,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      unknown: 0,
    },
  },
};

const printing = vue.defineComponent({
  inheritAttrs: false,
  setup:
    (_props, { attrs, slots }) =>
    () =>
      vue.h("div", [JSON.stringify(attrs), slots.default?.()]),
});

const pageList = (locale: Locale, state: State) => {
  let meta: { title?: string } = {};
  const data = state === "empty" ? NO_PAGES : PAGES;
  return renderScreen(
    locale,
    "app/pages/project/[project]/onpage/pages/index.vue",
    {
      definePageMeta: (value: { title?: string }) => {
        meta = value;
      },
      useRoute: () => ({ params: { project: "c1" }, query: {} }),
      useRouter: () => ({ replace: async () => {} }),
      useRequestHeaders: () => ({}),
      useAsyncData: async () => ({
        data: vue.ref(
          state === "loading" || state === "failed" ? NO_PAGES : data,
        ),
        status: vue.ref(
          state === "failed"
            ? "error"
            : state === "loading"
              ? "pending"
              : "success",
        ),
      }),
      useUrlInspection: () => ({
        connection: vue.ref({ kind: "none" }),
        quota: vue.ref(null),
        inspect: async () => [],
      }),
      useRhListLabels: () =>
        vue.computed(() => ({
          loading: (locale === "en" ? englishT : germanT)("list.loading"),
          failed: (locale === "en" ? englishT : germanT)("list.failed"),
          pager: (locale === "en" ? englishT : germanT)("list.pager"),
          previous: (locale === "en" ? englishT : germanT)("list.previous"),
          next: (locale === "en" ? englishT : germanT)("list.next"),
          range: () => "",
        })),
    },
    {},
    {
      "~/composables/useProjectCapabilities": {
        useProjectCapabilities: () => ({ can: () => true }),
      },
      "~/components/ui/switch": { Switch: printing },
    },
  ).then((output) => `${meta.title ?? ""} ${output}`);
};

describe("OnPage page list", () => {
  for (const state of STATES) {
    it(`leaves no German text in English (${state})`, async () => {
      const output = await pageList("en", state);
      expect(leftovers(output)).toEqual([]);
    });
  }

  it("says what it holds in English", async () => {
    const output = await pageList("en", "empty");
    for (const text of [
      '"empty-text":"No pages."',
      '"label":"Filter pages by reachability and HTTP status"',
      '"label":"Live"',
      '"label":"Pending"',
      '"label":"Redirected"',
      '"label":"Unreachable"',
      '"title":"Pages"',
      'aria-label="Breadcrumbs"',
    ]) {
      expect(output).toContain(text);
    }
    expect(output).toContain('"previous":"Previous page"');
  });

  it("keeps the German wording", async () => {
    const output = await pageList("de", "empty");
    for (const text of [
      '"empty-text":"Keine Seiten."',
      '"label":"Seiten nach Erreichbarkeit und HTTP-Status filtern"',
      '"label":"Live"',
      '"label":"Ausstehend"',
      '"label":"Weitergeleitet"',
      '"label":"Nicht erreichbar"',
      '"label":"Unbekannt"',
      '"title":"Seiten"',
      'aria-label="Brotkrumen"',
    ]) {
      expect(output).toContain(text);
    }
  });
});

/* ── Titles of every page ──────────────────────────────────────────────── */

const pageFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? pageFiles(join(dir, entry.name))
      : entry.name.endsWith(".vue")
        ? [join(dir, entry.name)]
        : [],
  );

/* The text of a title, or null for a page without one. */
const metaTitle = (file: string) => {
  const block = /definePageMeta\(\{[\s\S]*?\}\);/.exec(
    readFileSync(file, "utf8"),
  );
  return block ? (/title:\s*"([^"]*)"/.exec(block[0])?.[1] ?? null) : null;
};

const message = (messages: object, key: string) =>
  key
    .split(".")
    .reduce<unknown>(
      (found, part) => (found as Record<string, unknown> | undefined)?.[part],
      messages,
    );

/* A title that is not a key. Every name here is the same in both languages. */
const PLAIN_TITLES: string[] = [];

describe("tab titles", () => {
  const titled = pageFiles("app/pages").flatMap((file) => {
    const title = metaTitle(file);
    return title === null ? [] : [{ file, title }];
  });

  it("finds the titles of the pages", () => {
    expect(titled.length).toBeGreaterThan(70);
  });

  it("is a key of both languages on every page, or a plain name", () => {
    for (const { file, title } of titled) {
      if (PLAIN_TITLES.includes(title)) continue;
      expect(typeof message(de, title), `${file}: ${title} in de`).toBe(
        "string",
      );
      expect(typeof message(en, title), `${file}: ${title} in en`).toBe(
        "string",
      );
    }
  });

  it("is German in German and English in English on the pages of this ticket", () => {
    const of = (name: string, locale: Locale) => {
      const file = titled.find(({ file }) => file.endsWith(name))!;
      return (locale === "en" ? englishT : germanT)(file.title);
    };
    expect(of("account/mcp/index.vue", "de")).toBe("MCP-Zugriff");
    expect(of("account/mcp/index.vue", "en")).toBe("MCP access");
    expect(of("oauth-consent.vue", "de")).toBe("Zugriff autorisieren");
    expect(of("oauth-consent.vue", "en")).toBe("Authorize access");
    expect(of("onpage/events/index.vue", "de")).toBe("Ereignisse");
    expect(of("onpage/events/index.vue", "en")).toBe("Events");
    expect(of("onpage/pages/index.vue", "de")).toBe("Seiten");
    expect(of("onpage/pages/index.vue", "en")).toBe("Pages");
    expect(of("research/competitors.vue", "en")).toBe("Find competitors");
    expect(of("serp-tracking/rankings/[keyword]/index.vue", "en")).toBe(
      "Keyword detail",
    );
  });

  it("keeps the names of the product in German", () => {
    for (const [file, name] of [
      ["search-console/bing-detail.vue", "Bing"],
      ["onpage/index.vue", "OnPage"],
      ["research/backlinks.vue", "Backlinks"],
      ["serp-tracking/index.vue", "SERP Tracking"],
      ["onpage/audit/index.vue", "Site-Audit"],
      ["search-console/index.vue", "Search Performance"],
    ] as const) {
      const found = titled.find((entry) =>
        entry.file.endsWith(`project/[project]/${file}`),
      )!;
      expect(germanT(found.title), file).toBe(name);
    }
  });
});

/* ── The 404 of a property ─────────────────────────────────────────────── */

describe("a property that does not exist", () => {
  const pages = pageFiles("app/pages/project");

  it("is called so in the page's language on every project page", () => {
    const withCheck = pages.filter((file) =>
      readFileSync(file, "utf8").includes("statusCode: 404"),
    );
    expect(withCheck.length).toBeGreaterThan(10);
    for (const file of withCheck) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain('message: "Project not found"');
    }
    expect(germanT("overview.projectNotFound")).toBe("Projekt nicht gefunden");
    expect(englishT("overview.projectNotFound")).toBe("Project not found");
  });
});

/* ── Loading and failed ────────────────────────────────────────────────── */

describe("the text of a block that is not ready", () => {
  it("is passed the page's language on the dashboard", () => {
    const source = readFileSync("app/pages/dashboard.vue", "utf8");
    expect(source).toContain("stateText(usageState, t)");
    expect(source).toContain("stateText(activityState, t)");
    expect(source).toContain("stateText(projectsState.value, t)");
  });
});
