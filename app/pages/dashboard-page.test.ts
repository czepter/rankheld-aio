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
