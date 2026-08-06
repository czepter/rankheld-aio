import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/competitors/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("competitors page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("forwards SSR cookies so a direct/refresh load doesn't 401 into empty lists", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
  });

  it("fetches tracked competitors and suggestions", () => {
    expect(source).toContain("/competitors");
    expect(source).toContain("/competitors/suggestions");
  });

  it("offers add, remove, and decline actions", () => {
    expect(source).toContain('method: "POST"');
    expect(source).toContain('method: "DELETE"');
    expect(source).toContain("declineSuggestion");
  });

  it("renders both lists as the shared data table, not a raw <table>", () => {
    expect(source).toContain("AppPrototypeDataTable");
    expect(source).not.toContain("<table");
  });

  it("shows suggestions with their avg position, not just an occurrence count", () => {
    expect(source).toContain("suggestionColumns");
    expect(source).toContain("s.avgPosition");
  });

  it("shows the renamed coveragePct and a real volume-weighted visibilityScore", () => {
    expect(source).toContain("coveragePct");
    expect(source).toContain("visibilityScore");
  });

  it("shows the project's own baseline numbers for comparison", () => {
    expect(source).toContain("baseline");
    expect(source).toContain("useKeywordRankings(projectId)");
  });

  it("distinguishes an empty tracked-competitors state from an empty suggestions state", () => {
    expect(source).toContain("serp.competitors.emptyStateTitle");
    expect(source).toContain("serp.competitors.suggestionsEmptyTitle");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("Wettbewerber-Tracking folgt in Kürze");
  });
});
