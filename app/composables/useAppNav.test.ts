import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { isNavGroupOpen, useAppNav } from "./useAppNav";

type LocaleCode = "de" | "en";
type Dictionary = Record<string, unknown>;

const dictionaries: Record<LocaleCode, Dictionary> = { de, en };

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

function resolveKey(locale: LocaleCode, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node !== null && typeof node === "object"
          ? (node as Dictionary)[part]
          : undefined,
      dictionaries[locale],
    );
}

type Scenario = {
  path: string;
  /** Omit for the global (no project) nav. */
  project?: string;
  admin?: boolean;
  locale?: LocaleCode;
  /** "keys" makes `t` return `§<key>`, so any literal label stands out. */
  mode?: "keys" | "real";
  /** A Bing site is connected to the project. */
  bing?: boolean;
  /** The analytics areas are hidden from this user. */
  noAnalytics?: boolean;
  /** The project list says AI visibility is there for this project. */
  aiVisibility?: boolean;
};

/**
 * Runs `useAppNav` without Nuxt by stubbing the auto-imported globals, the way
 * useProjectData.test.ts does. `t` records every key it is asked for.
 */
function setup(scenario: Scenario) {
  const locale = ref<LocaleCode>(scenario.locale ?? "de");
  const requested = new Set<string>();

  const t = (key: string) => {
    requested.add(key);
    if (scenario.mode === "keys") return `§${key}`;
    const value = resolveKey(locale.value, key);
    if (typeof value !== "string" || value === "") {
      throw new Error(`Missing ${locale.value} translation: ${key}`);
    }
    return value;
  };

  vi.stubGlobal("computed", computed);
  vi.stubGlobal("useRoute", () => ({
    path: scenario.path,
    params: scenario.project ? { project: scenario.project } : {},
  }));
  vi.stubGlobal(
    "useLocalePath",
    () => (path: string) => (locale.value === "en" ? `/en${path}` : path),
  );
  vi.stubGlobal("useAuth", () => ({ isAdmin: ref(!!scenario.admin) }));
  vi.stubGlobal("useI18n", () => ({ t, locale }));
  vi.stubGlobal("useBingStatus", () => ({
    connected: ref(!!scenario.bing),
  }));

  vi.stubGlobal("useAnalyticsAccess", () => ({
    visible: ref(!scenario.noAnalytics),
  }));
  vi.stubGlobal("useAiVisibilityAvailable", () => ({
    available: ref(!!scenario.aiVisibility),
  }));

  const nav = useAppNav();
  return { nav, locale, requested };
}

/** Reads every computed the composable exposes, so all keys get requested. */
function readAll(nav: ReturnType<typeof useAppNav>) {
  return {
    entries: nav.projectNav.value,
    globalNav: nav.globalNav.value,
    adminNav: nav.adminNav.value,
    currentGroupKey: nav.currentGroupKey.value,
  };
}

const contexts: Scenario[] = [
  { path: "/project/p/annotations", project: "p", admin: true },
  { path: "/project/p/annotations", project: "p", admin: false },
  { path: "/project/p/annotations", project: "p", bing: true },
  { path: "/project/p/annotations", project: "p", aiVisibility: true },
  { path: "/dashboard", admin: true },
  { path: "/dashboard", admin: false },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAppNav labels come from the locale", () => {
  it("renders no literal text: every label and title is a nav key", () => {
    for (const context of contexts) {
      const { nav } = setup({ ...context, mode: "keys" });
      const all = readAll(nav);

      for (const entry of all.entries) {
        if (entry.kind === "link") {
          expect(entry.label).toMatch(/^§nav\./);
          continue;
        }
        expect(entry.title).toMatch(/^§nav\./);
        for (const item of entry.items) expect(item.label).toMatch(/^§nav\./);
      }
      for (const item of all.globalNav) {
        expect(item.label).toMatch(/^§nav\./);
      }
      if (all.adminNav) expect(all.adminNav.label).toMatch(/^§nav\./);
    }
  });

  it("only asks for keys that exist in de and en with a non-empty value", () => {
    const requested = new Set<string>();
    for (const context of contexts) {
      const run = setup({ ...context, mode: "keys" });
      readAll(run.nav);
      run.requested.forEach((key) => requested.add(key));
    }

    expect(requested.size).toBeGreaterThan(0);
    for (const key of requested) {
      for (const locale of ["de", "en"] as const) {
        const value = resolveKey(locale, key);
        expect(typeof value, `${locale}:${key}`).toBe("string");
        expect(value, `${locale}:${key}`).not.toBe("");
      }
    }
  });

  it("keeps the nav block of de and en in step", () => {
    expect(flatten(de.nav).sort()).toEqual(flatten(en.nav).sort());
  });

  it("leaves no orphan key in the nav block", () => {
    const used = new Set<string>();
    for (const context of contexts) {
      const run = setup({ ...context, mode: "keys" });
      readAll(run.nav);
      run.requested.forEach((key) => used.add(key));
    }

    // nav.sidebar.* is read by AppSidebar.vue itself, not by the composable.
    const sidebar = readFileSync(
      resolve(import.meta.dirname, "../components/app/AppSidebar.vue"),
      "utf8",
    );
    for (const match of sidebar.matchAll(/t\("(nav\.[A-Za-z.]+)"[),]/g)) {
      used.add(match[1]!);
    }

    const orphans = flatten(de.nav, "nav").filter((key) => !used.has(key));
    expect(orphans).toEqual([]);
  });

  it("leaves no hard-coded German text in AppSidebar.vue", () => {
    const sidebar = readFileSync(
      resolve(import.meta.dirname, "../components/app/AppSidebar.vue"),
      "utf8",
    );
    for (const literal of [
      "Property wählen",
      "Alle Properties",
      "Property hinzufügen",
    ]) {
      expect(sidebar).not.toContain(literal);
    }
    expect(sidebar).not.toMatch(/>\s*PROPERTIES\s*</);
    expect(sidebar).not.toMatch(/>\s*Properties\s*</);
  });
});

/** The sidebar as a reader sees it: links by label, groups with their items. */
const outline = (nav: ReturnType<typeof useAppNav>) =>
  nav.projectNav.value.map((entry) =>
    entry.kind === "link"
      ? [entry.label, entry.to]
      : {
          [entry.title]: entry.items.map((item) => [item.label, item.to]),
        },
  );

describe("useAppNav German output", () => {
  it("lists links and groups in one level, in this order", () => {
    const { nav } = setup({
      path: "/project/p",
      project: "p",
      admin: true,
      mode: "real",
    });

    expect(outline(nav)).toEqual([
      ["Übersicht", "/project/p"],
      {
        Maßnahmen: [
          ["Übersicht", "/project/p/recommendations"],
          ["Meine Maßnahmen", "/project/p/measures"],
          ["Striking Distance", "/project/p/search-console/opportunities"],
        ],
      },
      {
        "Search Performance": [
          ["Übersicht", "/project/p/search-console"],
          ["Suchanfragen", "/project/p/search-console/queries"],
          ["Seiten", "/project/p/search-console/pages"],
          ["Keyword-Gruppen", "/project/p/search-console/groups"],
        ],
      },
      {
        "SERP Tracking": [
          ["Übersicht", "/project/p/serp-tracking"],
          ["Keywords", "/project/p/serp-tracking/keywords"],
          ["Gruppen", "/project/p/serp-tracking/keywords/groups"],
          ["Wettbewerber", "/project/p/serp-tracking/competitors"],
        ],
      },
      {
        Recherche: [
          ["Keywords", "/project/p/research/keywords"],
          ["Gespeicherte Keywords", "/project/p/research/saved-keywords"],
          ["SERP-Vorschau", "/project/p/research/serp-preview"],
          ["Fragen", "/project/p/research/questions"],
          ["Domain", "/project/p/research/domain"],
          ["Wettbewerber", "/project/p/research/competitors"],
          ["Keyword-Lücke", "/project/p/research/keyword-gap"],
          ["Backlinks", "/project/p/research/backlinks"],
        ],
      },
      {
        OnPage: [
          ["Übersicht", "/project/p/onpage"],
          ["Ereignisse", "/project/p/onpage/events"],
          ["Seiten", "/project/p/onpage/pages"],
          ["Seitengruppen", "/project/p/onpage/pages/groups"],
          ["Sitemaps", "/project/p/onpage/sitemaps"],
          ["Site-Audit", "/project/p/onpage/audit"],
        ],
      },
      ["Analytics", "/project/p/analytics"],
      ["Notizen", "/project/p/annotations"],
      ["Erfolge", "/project/p/milestones"],
      ["Einstellungen", "/project/p/settings"],
    ]);
  });

  it("shows the property list outside a project, admin only to admins", () => {
    const admin = setup({ path: "/dashboard", admin: true, mode: "real" }).nav;
    expect(admin.globalNav.value.map((item) => [item.label, item.to])).toEqual([
      ["Properties", "/dashboard"],
    ]);
    expect(admin.adminNav.value).toEqual({ label: "Admin", to: "/admin" });

    const user = setup({ path: "/account", mode: "real" }).nav;
    expect(user.adminNav.value).toBeNull();
    expect(user.inProject.value).toBe(false);
  });
});

describe("useAppNav AI visibility entry", () => {
  const outlineWith = (aiVisibility: boolean) =>
    outline(
      setup({ path: "/project/p", project: "p", mode: "real", aiVisibility })
        .nav,
    ).map((entry) => (Array.isArray(entry) ? entry[0] : Object.keys(entry)[0]));

  it("follows SERP Tracking while the project has AI visibility", () => {
    const entries = outlineWith(true);
    expect(entries[entries.indexOf("SERP Tracking") + 1]).toBe(
      "KI-Sichtbarkeit",
    );
  });

  it("is not there while the project has no access", () => {
    expect(outlineWith(false)).not.toContain("KI-Sichtbarkeit");
  });
});

describe("useAppNav analytics entry", () => {
  const links = (noAnalytics: boolean) =>
    setup({
      path: "/project/p",
      project: "p",
      mode: "real",
      noAnalytics,
    }).nav.projectNav.value.flatMap((entry) =>
      entry.kind === "link" ? [entry.to] : [],
    );

  it("is there only while the areas are shown", () => {
    expect(links(false)).toContain("/project/p/analytics");
    expect(links(true)).not.toContain("/project/p/analytics");
  });
});

describe("useAppNav Maßnahmen entry", () => {
  it("is a group right after Übersicht, badge on its overview item", () => {
    const { nav } = setup({ path: "/project/p", project: "p", mode: "real" });
    const [overview, actions] = nav.projectNav.value;

    expect(overview).toMatchObject({ kind: "link", exact: true });
    expect(actions).toMatchObject({
      kind: "group",
      key: "recommendations",
      title: "Maßnahmen",
      base: "/project/p/recommendations",
    });
    expect(actions?.kind === "group" && actions.items).toMatchObject([
      {
        to: "/project/p/recommendations",
        label: "Übersicht",
        exact: true,
        badge: "recommendations",
      },
      {
        to: "/project/p/measures",
        label: "Meine Maßnahmen",
        badge: "measures",
      },
      {
        to: "/project/p/search-console/opportunities",
        label: "Striking Distance",
      },
    ]);
  });

  it("drops Striking Distance from the Search Console group", () => {
    const { nav } = setup({ path: "/project/p", project: "p", mode: "real" });
    const group = nav.projectNav.value.find(
      (entry) => entry.kind === "group" && entry.key === "searchConsole",
    );

    expect(
      group?.kind === "group" && group.items.map((item) => item.to),
    ).not.toContain("/project/p/search-console/opportunities");
  });
});

describe("useAppNav Bing block", () => {
  const group = (scenario: Partial<Scenario>) => {
    const { nav } = setup({
      path: "/project/p",
      project: "p",
      mode: "real",
      ...scenario,
    });
    const entry = nav.projectNav.value.find(
      (candidate) =>
        candidate.kind === "group" && candidate.key === "searchConsole",
    );
    if (entry?.kind !== "group") throw new Error("no Search Performance group");
    return entry;
  };

  it("keeps the group as it was without a Bing site", () => {
    expect(group({}).items.map((item) => item.label)).toEqual([
      "Übersicht",
      "Suchanfragen",
      "Seiten",
      "Keyword-Gruppen",
    ]);
  });

  it("adds Crawl & Index, URL-Einreichung and Backlinks under a Bing sub-heading", () => {
    const items = group({ bing: true }).items;

    expect(items.map((item) => [item.label, item.to])).toEqual([
      ["Übersicht", "/project/p/search-console"],
      ["Suchanfragen", "/project/p/search-console/queries"],
      ["Seiten", "/project/p/search-console/pages"],
      ["Keyword-Gruppen", "/project/p/search-console/groups"],
      ["Crawl & Index", "/project/p/search-console/crawl"],
      ["URL-Einreichung", "/project/p/search-console/submit"],
      ["Backlinks", "/project/p/search-console/backlinks"],
    ]);
    expect(
      items.filter((item) => item.heading).map((item) => item.label),
    ).toEqual(["Crawl & Index"]);
    expect(items.find((item) => item.heading)?.heading).toBe("Bing");
  });

  it("opens the group on the Bing pages", () => {
    const { nav } = setup({
      path: "/project/p/search-console/crawl",
      project: "p",
      bing: true,
    });
    expect(nav.currentGroupKey.value).toBe("searchConsole");
  });
});

describe("useAppNav Striking Distance route", () => {
  const at = (path: string) => setup({ path, project: "p", mode: "real" }).nav;

  it.each([
    "/project/p/recommendations",
    "/project/p/measures",
    "/project/p/search-console/opportunities",
  ])("makes the Maßnahmen group current on %s", (path) => {
    expect(at(path).currentGroupKey.value).toBe("recommendations");
  });

  it("keeps the Search Console group and its items inactive there", () => {
    const nav = at("/project/p/search-console/opportunities");
    expect(nav.currentGroupKey.value).not.toBe("searchConsole");
    expect(nav.isActive("/project/p/search-console", true)).toBe(false);
    expect(nav.isActive("/project/p/search-console/opportunities")).toBe(true);
  });
});

describe("useAppNav follows the locale", () => {
  it("re-renders English labels after the locale switches", () => {
    const { nav, locale } = setup({
      path: "/project/p",
      project: "p",
      mode: "real",
    });
    const labels = () =>
      nav.projectNav.value.map((entry) =>
        entry.kind === "link" ? entry.label : entry.title,
      );

    expect(labels()[0]).toBe("Übersicht");
    expect(labels()[7]).toBe("Notizen");

    locale.value = "en";

    expect(labels()).toEqual([
      "Overview",
      "Actions",
      "Search Performance",
      "SERP Tracking",
      "Research",
      "OnPage",
      "Analytics",
      "Notes",
      "Milestones",
      "Settings",
    ]);
    const overview = nav.projectNav.value[0]!;
    expect(overview.kind === "link" && overview.to).toBe("/en/project/p");
  });
});

describe("useAppNav active state", () => {
  const at = (path: string) => setup({ path, project: "p", mode: "real" }).nav;

  it.each([
    ["/project/p/search-console", "searchConsole"],
    ["/project/p/search-console/queries", "searchConsole"],
    ["/project/p/search-console/keywords/abc", "searchConsole"],
    ["/project/p/serp-tracking/rankings/abc", "serpTracking"],
    ["/project/p/onpage/pages/groups/abc", "onpage"],
    ["/project/p/research/keyword-gap", "research"],
    ["/project/p/analytics", null],
    ["/project/p", null],
    ["/project/p/annotations", null],
    ["/project/p/settings/search-console", null],
    ["/project/p/settings/serp-tracking", null],
  ])("opens the group holding %s", (path, key) => {
    expect(at(path).currentGroupKey.value).toBe(key);
  });

  it.each(["search-console", "serp-tracking", "project"])(
    "keeps project settings active on the %s sub-page",
    (page) => {
      expect(
        at(`/project/p/settings/${page}`).isActive("/project/p/settings"),
      ).toBe(true);
    },
  );

  it("keeps project settings inactive outside /settings", () => {
    expect(at("/project/p/serp-tracking").isActive("/project/p/settings")).toBe(
      false,
    );
  });

  it("tells the research pages with alike names apart", () => {
    const nav = at("/project/p/research/keyword-gap");

    expect(nav.isActive("/project/p/research/keyword-gap")).toBe(true);
    expect(nav.isActive("/project/p/research/keywords")).toBe(false);
  });

  it("opens the current group unless folded by hand", () => {
    expect(isNavGroupOpen({}, "onpage", "onpage")).toBe(true);
    expect(isNavGroupOpen({}, "onpage", "serpTracking")).toBe(false);
    expect(isNavGroupOpen({}, "onpage", null)).toBe(false);
    expect(isNavGroupOpen({ onpage: false }, "onpage", "onpage")).toBe(false);
    expect(isNavGroupOpen({ onpage: true }, "onpage", "serpTracking")).toBe(
      true,
    );
  });
});
