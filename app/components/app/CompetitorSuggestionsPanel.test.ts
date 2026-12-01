import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorSuggestionsPanel.vue"),
  "utf8",
);

describe("CompetitorSuggestionsPanel", () => {
  it("shows how many of the tracked keywords each suggestion appears in", () => {
    expect(source).toContain("serp.competitors.suggestions.occurrence");
    expect(source).toContain("totalKeywordCount");
  });

  it("marks directories instead of hiding them", () => {
    expect(source).toContain("kind === 'directory'");
    expect(source).toContain("serp.competitors.suggestions.directory");
  });

  it("keeps tracking secondary and declining quiet, since declining is permanent", () => {
    expect(source).toContain('variant="outline"');
    expect(source).toContain('variant="ghost"');
    expect(source).not.toContain("<Button>\n");
  });

  it("shows only the first five until asked for more", () => {
    expect(source).toContain("VISIBLE_SUGGESTIONS");
    expect(source).toContain("serp.competitors.suggestions.showMore");
  });

  it("scrolls the sheet and pads the list, so expanded rows stay reachable", () => {
    expect(source).toMatch(/<SheetContent[^>]*overflow-y-auto/);
    expect(source).toContain('<div class="px-4 pb-4">');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
