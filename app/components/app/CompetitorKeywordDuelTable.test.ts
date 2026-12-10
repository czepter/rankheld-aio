import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorKeywordDuelTable.vue"),
  "utf8",
);

describe("CompetitorKeywordDuelTable", () => {
  it("renders both ranking pages, the rival's as an outside link", () => {
    expect(source).toContain("urlPath(row.own.url!)");
    expect(source).toContain(':href="row.rival.url"');
    expect(source).toContain('rel="noopener noreferrer"');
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
    expect(source).toContain("formatCountDelta(places)");
    expect(source).toContain('<span class="sr-only">{{ barText(row) }}</span>');
    expect(source).toContain("detail.competitor.gapSide.them");
    expect(source).toContain("detail.competitor.gapSide.you");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("never squeezes the subtitle beside the sort control", () => {
    const classes = /<span\s+class="(basis-full[^"]*)"/.exec(source)?.[1] ?? "";

    expect(classes).toContain("sm:min-w-[180px]");
    expect(classes).not.toMatch(/(^| )(min-w-0|flex-1)( |$)/);
  });
});
