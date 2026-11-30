import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(
    import.meta.dirname,
    "project/[project]/serp-tracking/competitors/[competitor].vue",
  ),
  "utf8",
);

describe("competitor detail page", () => {
  it("uses the shared date-range filter, not a bespoke picker", () => {
    expect(source).toContain("AppPrototypeDateRangeFilter");
    expect(source).toContain("PROJECT_PERFORMANCE_PERIOD_OPTIONS");
  });

  it("fetches the whole duel from one endpoint", () => {
    expect(source).toContain("/detail");
  });

  it("surfaces a 404 for an unknown competitor instead of rendering an empty page", () => {
    expect(source).toContain("statusCode === 404");
    expect(source).toContain("createError({ statusCode: 404");
  });

  it("renders the four zones in order", () => {
    const strip = source.indexOf("AppCompetitorDuelStrip");
    const chart = source.indexOf("AppCompetitorDuelChart");
    const table = source.indexOf("AppCompetitorKeywordDuelTable");
    const pages = source.indexOf("AppCompetitorRivalPages");
    const movements = source.indexOf("AppCompetitorMovementList");
    expect(strip).toBeGreaterThan(-1);
    expect(chart).toBeGreaterThan(strip);
    expect(table).toBeGreaterThan(chart);
    expect(pages).toBeGreaterThan(table);
    expect(movements).toBeGreaterThan(table);
  });

  it("puts the similar-sites block list after the organic zones", () => {
    const movements = source.indexOf("AppCompetitorMovementList");
    const compareSites = source.indexOf("AppCompetitorCompareSitesList");
    expect(movements).toBeGreaterThan(-1);
    expect(compareSites).toBeGreaterThan(movements);
  });

  it("carries no primary button, since nothing on this page is a creating action", () => {
    expect(source).not.toContain("<Button>\n");
    /* An RhButton without a variant is the primary one. */
    expect(source).not.toMatch(/<RhButton>|<RhButton\s+@click/);
  });

  it("offers untracking as a quiet action, not a primary one", () => {
    expect(source).toContain('variant="secondary"');
    expect(source).not.toContain('variant="primary"');
  });

  it("asks before untracking and says when it failed", () => {
    expect(source).toContain('@click="askUntrack"');
    expect(source).toContain("ask: askUntrack,");
    expect(source).toContain("detail.competitor.untrackError");
    expect(source).toContain('role="alert"');
  });

  it("passes the page options join down to the keyword duel table", () => {
    expect(source).toContain(":page-options=");
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
