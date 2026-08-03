import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/keywords/groups/index.vue", import.meta.url),
  ),
  "utf8",
);

describe("tracked keyword groups index page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the groups list", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });

  it("forwards SSR cookies so a direct/refresh load doesn't 401 into an empty list", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
  });

  it("renders a card grid, not a table", () => {
    expect(source).toContain("grid");
    expect(source).not.toContain("<table");
  });

  it("opens TrackedKeywordGroupForm to create a group", () => {
    expect(source).toContain("TrackedKeywordGroupForm");
  });

  it("links each card to the group detail route", () => {
    expect(source).toContain("keywords/groups/");
  });

  it("shows an avg-position coverage caption per card", () => {
    expect(source).toContain("kpiAvgPositionCoverage");
    expect(source).toContain("rankedCount");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("Noch keine Gruppen. Erstelle oben eine neue Gruppe.");
  });

  it("shows an empty state instead of a bare paragraph", () => {
    expect(source).toContain("AppEmptyState");
  });
});
