import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

describe("properties page", () => {
  const page = read("dashboard.vue");

  it("shows three cards in a row from the desktop width on", () => {
    expect(page).toContain("md:grid-cols-2 xl:grid-cols-3");
  });

  it("reloads the shared project list before it opens a new property", () => {
    expect(page).toContain("await openCreatedProject({");
    expect(page).toContain(
      "reloadProjects: () => refreshNuxtData(PROJECTS_DATA_KEY),",
    );
    expect(page).toContain("navigateTo(path, { external: true })");
    /* The key the page reloads is the one the list is fetched under. */
    expect(read("../composables/useProjectData.ts")).toMatch(
      /useAsyncData\(\s*PROJECTS_DATA_KEY,/,
    );
  });
});

describe("usage on the properties page", () => {
  const page = read("dashboard.vue");

  it("shows two plain counts and a link to the account", () => {
    expect(page).toContain(`:title="t('dashboard.usage.title')"`);
    expect(page).toContain('t("dashboard.usage.keywords")');
    expect(page).toContain('t("dashboard.usage.pages")');
    expect(page).toContain(`:link-to="localePath('/account')"`);
    /* No limit exists, so nothing is measured against one. */
    expect(page).not.toMatch(/RhMeter|Kontingent| von \{\{|%/);
  });

  it("prints no number before the answer and does not block the list", () => {
    expect(page).toContain("sectionState(usageStatus.value, usage.value)");
    expect(page).toContain("{{ stateText(usageState, t) }}");
    expect(page).toContain("server: false,");
    expect(page).not.toMatch(/await useAsyncData\(\s*"user-usage"/);
  });
});

describe("a chosen team", () => {
  const page = read("dashboard.vue");

  it("narrows the cards and the search to its properties", () => {
    expect(page).toContain("inTeam(projects.value, team.value)");
    expect(page).toContain("return listed.value;");
    expect(page).toContain("listed.value.filter((project) =>");
  });
});
