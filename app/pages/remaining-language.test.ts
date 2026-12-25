/* RANKH-151: the notes and OnPage pages, the project settings, the account
   titles, two page titles, the 404 of a property and the own names of the
   shared parts, in German and
   English. The fixtures hold no German word, so a German word in the English
   output is a text of the screen. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { germanLeftovers, renderScreen } from "../test/english-screen";
import { loadSfc, renderToString, vue } from "../test/load-sfc";
import { englishT, germanT } from "../test/locale-t";

type Locale = "de" | "en";
const tOf = (locale: Locale) => (locale === "en" ? englishT : germanT);

/* Words of these screens that `germanLeftovers` does not know. */
const MORE_GERMAN =
  /\b(Notiz(en)?|Alle|Typ|Marken?|Vorfall|Maßnahme|Daten|Diagramms?|Tabelle|Erklärung|Tag|Messwert|Gut|Schlecht|Ziel|Stand|Fehler|Warnung|Gelesen|gelesen|Weiterleitung|Aufschlüsselung|Probleme|betroffen|gemessen|Ereignisse|Davor|Danach|Betrifft|Bearbeiten|Lädt|Konnte|Einstellungen|Projekt)\b/g;

const leftovers = (output: string) => [
  ...germanLeftovers(output),
  ...[...output.matchAll(MORE_GERMAN)].map((found) =>
    output.slice(Math.max(0, found.index - 40), found.index + 40),
  ),
];

type State = "ready" | "failed" | "loading" | "empty";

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

/* ── Notes ─────────────────────────────────────────────────────────────── */

const target = (value: string) => ({
  value,
  status: "rankt",
  position: 4.2,
  positionDelta: 1,
  clicksDeltaPercent: 12,
});

const note = {
  id: "n1",
  date: "2026-11-03",
  note: "New pricing page",
  keywords: ["wedding"],
  pages: ["/pricing"],
  kind: "measure",
  clicksWindow: {
    status: "complete",
    before: 50,
    after: 60,
    deltaPercent: 20,
    beforeDaysWithData: 14,
    afterDaysWithData: 14,
    afterFinalDays: 14,
    daily: [{ date: "2026-11-02", clicks: 3 }],
  },
  targetSummary: { keywordCount: 1, pageCount: 2, label: "" },
  summary: {
    status: "rankt",
    averagePosition: 4.2,
    positionDelta: 1.3,
    isPartial: false,
  },
  keywordDetails: [target("wedding")],
  pageDetails: [target("/pricing")],
};

const NOTES: Record<string, [unknown, unknown]> = {
  "annotations/timeline": [
    {
      annotations: [note],
      summary: { total: 3, returned: 1, limit: 1, hasMore: true },
    },
    {
      annotations: [],
      summary: { total: 0, returned: 0, limit: 1, hasMore: false },
    },
  ],
  annotations: [{ annotations: [] }, { annotations: [] }],
  overview: [{ trend: [{ date: "2026-11-03", clicks: 4 }] }, { trend: [] }],
};

async function notesPage(locale: Locale, state: State, drawer = false) {
  let title = "";
  let nulls = 0;
  const output = await renderScreen(
    locale,
    "app/pages/project/[project]/annotations.vue",
    {
      useRoute: () => ({ params: { project: "c1" }, query: {}, path: "/" }),
      useRouter: () => ({ replace: async () => {} }),
      navigateTo: () => {},
      useHead: (head: { title: () => string }) => {
        title = head.title();
      },
      useSectionResource: (_project: string, name: string) =>
        resource(state, NOTES[name]![0], NOTES[name]![1]),
      /* The first `ref(null)` of the page is the drawer's note. */
      ref: (value: unknown) =>
        vue.ref(value === null && drawer && nulls++ === 0 ? note : value),
    },
  );
  return `${title} ${output}`;
}

describe("notes page", () => {
  for (const state of STATES) {
    it(`leaves no German text in English (${state})`, async () => {
      expect(leftovers(await notesPage("en", state))).toEqual([]);
    });
  }

  it("leaves no German text in the English drawer", async () => {
    const output = await notesPage("en", "ready", true);
    expect(leftovers(output)).toEqual([]);
    for (const text of [
      "Affects",
      "Ranking status",
      "2 pages · 1 keyword",
      "Position, 14 days after",
    ]) {
      expect(output).toContain(text);
    }
  });

  it("keeps the German wording", async () => {
    const full = await notesPage("de", "ready", true);
    for (const text of [
      "Notizen",
      "3 Notizen",
      '"label":"Notiz hinzufügen"',
      '"label":"Alle"',
      '"label":"Maßnahme"',
      '"title":"Klicks pro Tag"',
      "Neueste 1 von 3 Notizen.",
      "Klicks, 14 Tage danach",
      "2 Seiten · 1 Keyword",
      "Ranking-Status",
      "Klicks der Property, je 14 Tage",
    ]) {
      expect(full).toContain(text);
    }
    const empty = await notesPage("de", "empty");
    expect(empty).toContain("Noch keine Notizen.");
    expect(empty).toContain('"empty-text":"Keine Daten."');
    expect(await notesPage("de", "loading")).toContain("Lädt …");
    expect(await notesPage("de", "failed")).toContain(
      "Konnte nicht geladen werden.",
    );
  });
});

/* ── OnPage overview ───────────────────────────────────────────────────── */

const page = (statusCode: number, cwvStatus: string | null) => ({
  statusCode,
  cwvStatus,
  inSitemap: statusCode !== 500,
});

const trendDay = (date: string) => ({
  date,
  pagesLive: 10,
  http3xx: 1,
  http4xx: 2,
  http5xx: 0,
  cwvGoodPct: 70,
});

const emptyTrend = { trend: [], summary: null, deltas: {}, measuredOn: null };

const ONPAGE: Record<string, [unknown, unknown]> = {
  "onpage-trend": [
    {
      trend: [trendDay("2026-11-02"), trendDay("2026-11-09")],
      summary: {
        pagesLive: 10,
        httpErrors: 2,
        cwvGoodPct: 70,
        cwvMeasured: 8,
        sitemapCovered: 9,
        sitemapMissing: 1,
        sitemapOrphaned: 2,
        sitemapCoveragePct: 90,
      },
      deltas: {},
      measuredOn: "2026-11-09",
    },
    emptyTrend,
  ],
  "pages/technical": [
    { pages: [page(404, "poor"), page(500, "needs-improvement")] },
    { pages: [] },
  ],
  cwv: [
    {
      cwvData: [{ lcpStatus: "good", inpStatus: "poor", clsStatus: null }],
    },
    { cwvData: [] },
  ],
  annotations: [{ annotations: [] }, { annotations: [] }],
  sitemaps: [
    {
      sitemaps: ["ok", "warn", "error"].map((status, index) => ({
        cuid: status,
        url: `https://example.com/${index}.xml`,
        discovered: index + 1,
        lastRead: "2026-11-09",
        status,
      })),
    },
    { sitemaps: [] },
  ],
  "onpage-events": [
    { events: [{ id: "e1" }], counts: { total: 7 } },
    { events: [], counts: { total: 0 } },
  ],
  "audit/runs": [
    { runs: [], renderAvailable: true },
    { runs: [], renderAvailable: true },
  ],
};

const onpagePage = (locale: Locale, state: State) =>
  renderScreen(locale, "app/pages/project/[project]/onpage/index.vue", {
    useRoute: () => ({ params: { project: "c1" }, query: {} }),
    useRouter: () => ({ replace: async () => {} }),
    useProjectData: async () => ({
      projects: vue.ref([{ id: "c1", domain: "example.com" }]),
    }),
    useSectionResource: (_project: string, name: string) =>
      resource(state, ONPAGE[name]![0], ONPAGE[name]![1]),
  });

describe("OnPage overview", () => {
  for (const state of STATES) {
    it(`leaves no German text in English (${state})`, async () => {
      expect(leftovers(await onpagePage("en", state))).toEqual([]);
    });
  }

  it("keeps the German wording", async () => {
    const full = await onpagePage("de", "ready");
    for (const text of [
      '"title":"Seiten ohne Status 200"',
      '"link-label":"Seiten öffnen"',
      '"link-label":"Sitemaps öffnen"',
      "Verbesserungswürdig",
      "Core Web Vitals verbesserungswürdig",
      "Seite nicht gefunden (404)",
      "2 Seiten betroffen",
      "Abruf fehlgeschlagen · zuletzt versucht am",
      "1 von 7 in 7 Tagen",
      "2 Seiten in der Sitemap ohne HTTP 2xx.",
    ]) {
      expect(full).toContain(text);
    }
    const empty = await onpagePage("de", "empty");
    for (const text of [
      '"empty-text":"Keine Daten."',
      "Keine Seiten erfasst.",
      "Keine Sitemap gefunden.",
      "Keine Ereignisse in den letzten 7 Tagen.",
    ]) {
      expect(empty).toContain(text);
    }
  });
});

/* ── Project settings ──────────────────────────────────────────────────── */

/* Words of these two screens that `leftovers` does not know. */
const SETTINGS_GERMAN = /Kopieren|Tippe|Kopiert|kopiert|Entfernt|Kosten/;

const settingsGlobals = (locale: Locale, toasts: string[] = []) => ({
  useI18n: () => ({ t: tOf(locale), locale: vue.ref(locale) }),
  useRoute: () => ({
    params: { project: "c1" },
    query: {},
    path: "/project/c1/settings/project",
  }),
  useProjectData: async () => ({
    projects: vue.ref([{ id: "c1", name: "Shop", domain: "example.com" }]),
  }),
  useNuxtApp: () => ({
    $toast: {
      success: (text: string) => toasts.push(text),
      error: (text: string) => toasts.push(text),
    },
  }),
  navigateTo: () => {},
});

async function projectSettings(locale: Locale, dialog = false) {
  let meta: { title?: string } = {};
  let falses = 0;
  const output = await renderScreen(
    locale,
    "app/pages/project/[project]/settings/project.vue",
    {
      ...settingsGlobals(locale),
      definePageMeta: (value: { title?: string }) => {
        meta = value;
      },
      /* The first `ref(false)` of the page opens the delete dialog. */
      ref: (value: unknown) =>
        vue.ref(value === false && dialog && falses++ === 0 ? true : value),
    },
  );
  return `${tOf(locale)(meta.title ?? "")} ${output}`;
}

type Bindings = {
  copyProjectId: () => Promise<void>;
  deleteProject: () => Promise<void>;
  deleteConfirmation: { value: string };
  deleteError: { value: string };
};

/** The page's own functions, to reach its toasts and error message. */
async function projectSettingsScript(locale: Locale, toasts: string[]) {
  const component = (await loadSfc(
    "app/pages/project/[project]/settings/project.vue",
    {
      modules: {
        "~/utils/prototype-format": await import("../utils/prototype-format"),
        "~/utils/project-delete-confirmation":
          await import("../utils/project-delete-confirmation"),
      },
      globals: {
        ...settingsGlobals(locale, toasts),
        ref: vue.ref,
        computed: vue.computed,
        definePageMeta: () => {},
        useLocalePath: () => (to: string) => to,
      },
    },
  )) as unknown as {
    setup: (props: object, context: object) => Promise<Bindings>;
  };
  let bindings!: Bindings;
  await renderToString(
    vue.createSSRApp({
      async setup() {
        bindings = await component.setup({}, { expose: () => {} });
        return () => null;
      },
    }),
  );
  return bindings;
}

const capabilities = {
  "~/composables/useProjectCapabilities": {
    useProjectCapabilities: () => ({
      teamsEnabled: vue.ref(true),
      can: () => true,
    }),
  },
  "~/composables/useAnalyticsAccess": {
    useAnalyticsAccess: () => ({ visible: vue.ref(true) }),
  },
  "~/composables/useBingStatus": {
    useBingStatus: () => ({ data: vue.ref(null) }),
    bingNavDot: () => null,
    searchPerformanceDot: () => null,
  },
  "~/utils/project-syncs-state": { syncNavDot: () => null },
};

async function settingsShell(locale: Locale, sub = "project") {
  let meta: { title?: string } = {};
  const output = await renderScreen(
    locale,
    "app/pages/project/[project]/settings.vue",
    {
      ...settingsGlobals(locale),
      useRoute: () => ({
        params: { project: "c1" },
        query: {},
        path: `/project/c1/settings/${sub}`,
      }),
      useProjectSyncOverview: async () => ({
        data: vue.ref({ property: null }),
      }),
      definePageMeta: (value: { title?: string }) => {
        meta = value;
      },
    },
    {},
    capabilities,
  );
  return `${tOf(locale)(meta.title ?? "")} ${output}`;
}

describe("project settings", () => {
  for (const dialog of [false, true]) {
    it(`leaves no German text in English (dialog ${dialog ? "open" : "closed"})`, async () => {
      const output = await projectSettings("en", dialog);
      expect(leftovers(output)).toEqual([]);
      expect(output).not.toMatch(SETTINGS_GERMAN);
      expect(output).toContain('"aria-label":"Project ID"');
      if (dialog) {
        expect(output).toContain("Delete example.com?");
        expect(output).toMatch(
          /Type <span class="font-mono text-fg">example\.com<\/span> to confirm/,
        );
        expect(output).toContain("SERP keywords with history");
      }
    });
  }

  it("keeps the German wording", async () => {
    const output = await projectSettings("de", true);
    for (const text of [
      "Projekt ",
      '"title":"Projekt-ID"',
      '"subtitle":"Für MCP-Clients und Exporte."',
      '"aria-label":"Projekt-ID"',
      "Kopieren",
      '"label":"Projekt löschen"',
      "Entfernt alle Daten dieses Projekts endgültig.",
      "example.com löschen?",
      "Diese Daten werden endgültig entfernt. Laufendes SERP-Tracking endet sofort.",
      "Search-Console-Daten",
      "SERP-Keywords mit Verlauf",
      "Gruppen und Seiten",
      "Notizen",
      "Einstellungen",
      "Abbrechen",
      "Endgültig löschen",
    ]) {
      expect(output).toContain(text);
    }
    expect(output).toMatch(
      /Tippe <span class="font-mono text-fg">example\.com<\/span> zur Bestätigung/,
    );
  });

  it.each([
    [
      "de",
      "Project-ID kopiert",
      "Project-ID konnte nicht kopiert werden.",
      "Projekt konnte nicht gelöscht werden.",
    ],
    [
      "en",
      "Project ID copied",
      "The project ID could not be copied.",
      "The project could not be deleted.",
    ],
  ] as const)(
    "reports copying and deleting in %s",
    async (locale, copied, notCopied, notDeleted) => {
      const toasts: string[] = [];
      const page = await projectSettingsScript(locale, toasts);
      let works = true;
      vi.stubGlobal("navigator", {
        clipboard: {
          writeText: async () => {
            if (!works) throw new Error("denied");
          },
        },
      });
      vi.stubGlobal("$fetch", async () => {
        throw new Error("offline");
      });
      try {
        await page.copyProjectId();
        works = false;
        await page.copyProjectId();
        page.deleteConfirmation.value = "example.com";
        await page.deleteProject();
      } finally {
        vi.unstubAllGlobals();
      }
      expect(toasts).toEqual([copied, notCopied]);
      expect(page.deleteError.value).toBe(notDeleted);
    },
  );
});

describe("project settings shell", () => {
  it("leaves no German text in English", async () => {
    for (const sub of ["project", ""]) {
      const output = await settingsShell("en", sub);
      expect(leftovers(output)).toEqual([]);
      expect(output).not.toMatch(SETTINGS_GERMAN.source.replace("|Kosten", ""));
      expect(output.startsWith("Settings ")).toBe(true);
      expect(output).toContain('"title":"Settings"');
      expect(output).toContain('aria-label="Settings"');
      expect(output).toContain('"label":"Overview"');
    }
  });

  it("keeps the German wording", async () => {
    const output = await settingsShell("de");
    expect(output.startsWith("Einstellungen ")).toBe(true);
    for (const text of [
      '"title":"Einstellungen"',
      'aria-label="Einstellungen"',
      '"label":"Übersicht"',
      '"label":"Einstellungen"',
      '"label":"Projekt"',
      "SERP Tracking",
    ]) {
      expect(output).toContain(text);
    }
  });
});

/* ── Titles and the 404 ────────────────────────────────────────────────── */

/* The meta title of a page, without rendering it. */
function tabTitle(locale: Locale, name: string) {
  const source = readFileSync(`app/pages/account/${name}.vue`, "utf8");
  const key = /definePageMeta\(\{[^}]*title: "([^"]+)"/.exec(source)![1]!;
  return tOf(locale)(key);
}

async function accountPage(locale: Locale, name: "email" | "profile") {
  let meta: { title?: string } = {};
  const output = await renderScreen(locale, `app/pages/account/${name}.vue`, {
    definePageMeta: (value: { title?: string }) => {
      meta = value;
    },
    useAuth: () => ({
      client: {},
      user: vue.ref({ name: "Ada", email: "ada@example.com" }),
      session: vue.ref({}),
    }),
    useNuxtApp: () => ({ $toast: { success() {}, error() {} } }),
    toTypedSchema: (schema: unknown) => schema,
    useForm: () => ({
      handleSubmit: (run: unknown) => run,
      resetForm: () => {},
      setFieldValue: () => {},
    }),
  });
  /* app.vue translates a meta title that is a key. */
  return { output, tabTitle: tOf(locale)(meta.title ?? "") };
}

describe("account titles", () => {
  it("are German in German", async () => {
    const email = await accountPage("de", "email");
    expect(email.output).toContain('"title":"E-Mail"');
    expect(email.tabTitle).toBe("E-Mail-Einstellungen");
    expect((await accountPage("de", "profile")).tabTitle).toBe(
      "Profileinstellungen",
    );
    expect(tabTitle("de", "costs")).toBe("Kosteneinstellungen");
    expect(tabTitle("de", "tracking")).toBe("Tracking-Einstellungen");
  });

  it("stay English in English", async () => {
    const email = await accountPage("en", "email");
    expect(email.output).toContain('"title":"Email"');
    expect(email.tabTitle).toBe("Email settings");
    expect((await accountPage("en", "profile")).tabTitle).toBe(
      "Profile settings",
    );
    expect(tabTitle("en", "costs")).toBe("Cost settings");
    expect(tabTitle("en", "tracking")).toBe("Tracking settings");
  });
});

describe("keyword gap", () => {
  it("has a tab title in both languages", () => {
    const source = readFileSync(
      "app/pages/project/[project]/research/keyword-gap.vue",
      "utf8",
    );
    expect(source).toContain('title: "research.gap.title",');
    expect(germanT("research.gap.title")).toBe("Keyword-Lücke");
    expect(englishT("research.gap.title")).toBe("Keyword gap");
  });
});

describe("an unknown property", () => {
  const message = (locale: Locale) =>
    renderScreen(locale, "app/pages/project/[project]/index.vue", {
      useRoute: () => ({ params: { project: "gone" }, query: {} }),
      useProjectData: async () => ({ projects: vue.ref([]) }),
      createError: (error: { message: string }) => new Error(error.message),
    });

  it("is reported in the page's language", async () => {
    await expect(message("de")).rejects.toThrow("Projekt nicht gefunden");
    await expect(message("en")).rejects.toThrow("Project not found");
  });
});

/* ── Shared parts without a name from the caller ───────────────────────── */

const part = (locale: Locale, name: string, props: Record<string, unknown>) =>
  renderScreen(locale, `app/components/rh/${name}.vue`, {}, props);

const parts = async (locale: Locale) =>
  [
    await part(locale, "RhSegToggle", { modelValue: "chart" }),
    await part(locale, "RhKpi", { label: "CTR", value: "1", info: "x" }),
    await part(locale, "RhBarChart", {
      points: [{ date: "2026-11-02", value: null }],
      unit: "x",
      summary: "x",
    }),
    await part(locale, "RhChartCard", { title: "CTR", state: "loading" }),
    await part(locale, "RhChartCard", { title: "CTR", state: "failed" }),
  ].join(" ");

describe("shared parts", () => {
  it("name themselves in the page's language", async () => {
    const german = await parts("de");
    for (const text of [
      'aria-label="Diagramm"',
      'aria-label="Tabelle"',
      'aria-label="Erklärung zu CTR"',
      "keine Daten",
      "Lädt …",
      "Konnte nicht geladen werden.",
    ]) {
      expect(german).toContain(text);
    }
    const english = await parts("en");
    expect(leftovers(english)).toEqual([]);
    expect(english).toContain('aria-label="Table"');
    expect(english).toContain('aria-label="About CTR"');
    expect(english).toContain("no data");
  });

  it("lets a caller's own name win", async () => {
    const output = await part("en", "RhSegToggle", {
      modelValue: "chart",
      chartLabel: "Bars",
    });
    expect(output).toContain('aria-label="Bars"');
  });
});
