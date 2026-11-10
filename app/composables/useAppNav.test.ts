import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { useAppNav } from "./useAppNav";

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

  const nav = useAppNav();
  return { nav, locale, requested };
}

/** Reads every computed the composable exposes, so all keys get requested. */
function readAll(nav: ReturnType<typeof useAppNav>) {
  return {
    groups: nav.projectNavGroups.value,
    globalNav: nav.globalNav.value,
    globalGroupLabel: nav.globalGroupLabel.value,
    bottomNav: nav.bottomNav.value,
    breadcrumb: nav.breadcrumb.value,
  };
}

const contexts: Scenario[] = [
  { path: "/project/p/annotations", project: "p", admin: true },
  { path: "/project/p/annotations", project: "p", admin: false },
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

      for (const group of all.groups) {
        expect(group.title).toMatch(/^§nav\./);
        expect(group.label).toBe(group.title.toLocaleUpperCase());
        for (const item of group.items) expect(item.label).toMatch(/^§nav\./);
      }
      for (const item of [...all.globalNav, ...all.bottomNav]) {
        expect(item.label).toMatch(/^§nav\./);
      }
      expect(all.globalGroupLabel).toMatch(/^§NAV\./);
      expect(all.breadcrumb.leaf).toMatch(/^§nav\./);
      if (all.breadcrumb.parent) {
        expect(all.breadcrumb.parent).toMatch(/^§nav\./);
      }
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
    for (const match of sidebar.matchAll(/t\("(nav\.[A-Za-z.]+)"\)/g)) {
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

describe("useAppNav German output is unchanged", () => {
  // The reference list is the nav as it read before the labels moved into
  // the locale files. `to` is the localePath of the default locale.
  const projectReference = [
    {
      label: "DASHBOARD",
      title: "Dashboard",
      items: [["Performance", "/project/p"]],
    },
    {
      label: "SEARCH CONSOLE",
      title: "Search Console",
      items: [
        ["Übersicht", "/project/p/search-console"],
        ["Suchanfragen", "/project/p/search-console/queries"],
        ["Seiten", "/project/p/search-console/pages"],
        ["Keyword-Gruppen", "/project/p/search-console/groups"],
        ["Striking Distance", "/project/p/search-console/opportunities"],
      ],
    },
    {
      label: "SERP TRACKING",
      title: "SERP Tracking",
      items: [
        ["Übersicht", "/project/p/serp-tracking"],
        ["Keywords", "/project/p/serp-tracking/keywords"],
        ["Gruppen", "/project/p/serp-tracking/keywords/groups"],
        ["Competitors", "/project/p/serp-tracking/competitors"],
        ["Einstellungen", "/project/p/serp-tracking/settings"],
      ],
    },
    {
      label: "ONPAGE",
      title: "OnPage",
      items: [
        ["Übersicht", "/project/p/onpage"],
        ["Seiten", "/project/p/onpage/pages"],
        ["Seitengruppen", "/project/p/onpage/pages/groups"],
        ["Sitemaps", "/project/p/onpage/sitemaps"],
      ],
    },
    {
      label: "ANNOTATIONEN",
      title: "Annotationen",
      items: [["Annotationen", "/project/p/annotations"]],
    },
  ];

  it("shows the same sidebar groups, items and routes in German", () => {
    const { nav } = setup({
      path: "/project/p",
      project: "p",
      admin: true,
      mode: "real",
    });

    expect(
      nav.projectNavGroups.value.map((group) => ({
        label: group.label,
        title: group.title,
        items: group.items.map((item) => [item.label, item.to]),
      })),
    ).toEqual(projectReference);
  });

  it("shows the same global and bottom nav in German", () => {
    const project = setup({
      path: "/project/p",
      project: "p",
      admin: true,
      mode: "real",
    });
    expect(project.nav.globalNav.value.map((item) => item.label)).toEqual([
      "Properties",
    ]);
    expect(project.nav.globalGroupLabel.value).toBe("PROPERTIES");
    expect(
      project.nav.bottomNav.value.map((item) => [item.label, item.to]),
    ).toEqual([
      ["Projekt-Einstellungen", "/project/p/settings"],
      ["Settings", "/account"],
      ["Admin", "/admin"],
    ]);

    const global = setup({ path: "/dashboard", mode: "real" });
    expect(
      global.nav.bottomNav.value.map((item) => [item.label, item.to]),
    ).toEqual([["Settings", "/account"]]);
  });
});

describe("useAppNav follows the locale", () => {
  it("re-renders English labels after the locale switches", () => {
    const { nav, locale } = setup({
      path: "/project/p",
      project: "p",
      admin: true,
      mode: "real",
    });

    expect(nav.projectNavGroups.value[1]!.items[1]!.label).toBe("Suchanfragen");
    expect(nav.projectNavGroups.value[1]!.label).toBe("SEARCH CONSOLE");
    expect(nav.projectNavGroups.value[4]!.label).toBe("ANNOTATIONEN");

    locale.value = "en";

    expect(nav.projectNavGroups.value[1]!.items[1]!.label).toBe("Queries");
    expect(nav.projectNavGroups.value[4]!.label).toBe("ANNOTATIONS");
    expect(nav.projectNavGroups.value[0]!.items[0]!.to).toBe("/en/project/p");
    expect(nav.bottomNav.value.map((item) => item.label)).toEqual([
      "Project settings",
      "Settings",
      "Admin",
    ]);
    expect(nav.globalGroupLabel.value).toBe("PROPERTIES");
  });
});

describe("useAppNav breadcrumb", () => {
  const crumb = (scenario: Scenario) =>
    setup({ ...scenario, mode: "real" }).nav.breadcrumb.value;

  it("names the group and the item in German", () => {
    expect(
      crumb({ path: "/project/p/search-console/queries", project: "p" }),
    ).toEqual({ parent: "Search Console", leaf: "Suchanfragen" });
    expect(
      crumb({ path: "/project/p/serp-tracking/settings", project: "p" }),
    ).toEqual({ parent: "SERP Tracking", leaf: "Einstellungen" });
    expect(crumb({ path: "/project/p/onpage/sitemaps", project: "p" })).toEqual(
      { parent: "OnPage", leaf: "Sitemaps" },
    );
  });

  it("names the group and the item in English", () => {
    expect(
      crumb({
        path: "/en/project/p/search-console/queries",
        project: "p",
        locale: "en",
      }),
    ).toEqual({ parent: "Search Console", leaf: "Queries" });
    expect(
      crumb({
        path: "/en/project/p/onpage/pages/groups",
        project: "p",
        locale: "en",
      }),
    ).toEqual({ parent: "OnPage", leaf: "Page groups" });
  });

  it("shows only the leaf where the group repeats itself", () => {
    expect(crumb({ path: "/project/p/annotations", project: "p" })).toEqual({
      parent: null,
      leaf: "Annotationen",
    });
    expect(
      crumb({ path: "/en/project/p/annotations", project: "p", locale: "en" }),
    ).toEqual({ parent: null, leaf: "Annotations" });
  });

  it("keeps the German parent of the inline groups in title case", () => {
    // Regression guard: the parent must be "Einstellungen", never the
    // upper-case sidebar form "EINSTELLUNGEN".
    expect(crumb({ path: "/account" })).toEqual({
      parent: "Einstellungen",
      leaf: "Settings",
    });
    expect(crumb({ path: "/admin", admin: true })).toEqual({
      parent: "Einstellungen",
      leaf: "Admin",
    });
    expect(
      crumb({ path: "/project/p/settings", project: "p", admin: true }),
    ).toEqual({ parent: "Einstellungen", leaf: "Projekt-Einstellungen" });
    expect(crumb({ path: "/dashboard" })).toEqual({
      parent: null,
      leaf: "Properties",
    });
  });

  it("shows only the leaf for /en/account, where both names are Settings", () => {
    expect(crumb({ path: "/en/account", locale: "en" })).toEqual({
      parent: null,
      leaf: "Settings",
    });
    expect(crumb({ path: "/en/admin", admin: true, locale: "en" })).toEqual({
      parent: "Settings",
      leaf: "Admin",
    });
    expect(crumb({ path: "/en/dashboard", locale: "en" })).toEqual({
      parent: null,
      leaf: "Properties",
    });
  });

  it("stays empty on pages that match no nav item", () => {
    expect(
      crumb({ path: "/project/p/search-console/keywords/foo", project: "p" }),
    ).toEqual({ parent: null, leaf: "" });
  });
});
