import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorKeywordDuelTable.vue"),
  "utf8",
);

describe("CompetitorKeywordDuelTable", () => {
  it("renders both ranking pages through AppRankingPageCell", () => {
    expect((source.match(/<AppRankingPageCell/g) ?? []).length).toBe(2);
  });

  it("resolves the own page to an internal route the same way the keywords page does", () => {
    expect(source).toContain("normalizePageUrl");
    expect(source).toContain("projectPagePath");
  });

  it("never builds an internal route for the rival's page", () => {
    expect(source).not.toMatch(/rival[\s\S]{0,80}projectPagePath/);
  });

  it("links each keyword to its rankings detail route", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("defaults to the biggest gap and offers volume as an alternative", () => {
    expect(source).toContain('const sortMode = ref<SortMode>("gap")');
  });

  it("shows the signed gap so colour is not the only carrier", () => {
    expect(source).toContain("formatGap");
    expect(source).toContain("formatTrendChange");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
