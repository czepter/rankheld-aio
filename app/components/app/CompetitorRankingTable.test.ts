import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorRankingTable.vue"),
  "utf8",
);

describe("CompetitorRankingTable", () => {
  it("pins the project's own row to the top of every sort state", () => {
    expect(source).toContain(":row-sorts-first=");
    expect(source).toContain("row.own");
  });

  it("keeps the real standing visible on the pinned row", () => {
    expect(source).toContain("serp.competitors.ranking.placeOf");
  });

  it("labels the delta with the active comparison mode rather than a fixed window", () => {
    expect(source).toMatch(/compare === ['"]year['"]/);
    expect(source).toContain("serp.competitors.ranking.deltaPrevious");
    expect(source).toContain("serp.competitors.ranking.deltaYear");
  });

  it("shows the delta sign, so colour is not the only carrier", () => {
    expect(source).toContain("formatDelta");
    expect(source).toContain("formatTrendChange");
  });

  it("offers no remove action on the project's own row", () => {
    expect(source).toContain('v-if="!row.own"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("links a competitor row to its detail page, own row excluded", () => {
    expect(source).toContain("competitorDetailHref");
    expect(source).toContain("!row.own && row.id");
  });
});

describe("CompetitorRankingTable density", () => {
  it("scales visibility bars against the leader, not against 100%", () => {
    // Visibility is a volume-weighted score, not a percentage of anything:
    // single-digit values are normal, so a bar out of 100 would be a sliver.
    expect(source).toContain("maxVisibility");
  });

  it("shows each domain's trend inline rather than only in the chart", () => {
    expect(source).toContain("sparklineFor");
  });

  it("reuses the chart's competitor greys so a row and its line match", () => {
    expect(source).toContain("COMPETITOR_STROKES");
  });

  it("derives head-to-head from the shared helper, not an inline threshold", () => {
    expect(source).toContain("headToHeadRecord");
    expect(source).not.toMatch(/[<>]=?\s*2\b.*\bdiff\b/);
  });

  it("counts ranked keywords off the matrix instead of the coverage percentage", () => {
    expect(source).toContain("rankedCountByDomain");
  });
});

describe("CompetitorRankingTable similar-sites block column", () => {
  it("places the column after coverage and before the duel column", () => {
    const coverage = source.indexOf('{ key: "coverage"');
    const compareSites = source.indexOf('{ key: "compareSites"');
    const duel = source.indexOf('{ key: "duel"');
    expect(coverage).toBeGreaterThan(-1);
    expect(compareSites).toBeGreaterThan(coverage);
    expect(duel).toBeGreaterThan(compareSites);
    expect(source).toContain("serp.competitors.columns.compareSites");
  });

  it("sorts the column by the count, not by its text", () => {
    expect(source).toMatch(
      /columnKey === 'compareSites'\s*\? \(row\.compareSitesDays as number\)/,
    );
  });

  it("says there is no measurement instead of printing zero of zero", () => {
    expect(source).toContain('v-if="row.measuredDays === 0"');
    expect(source).toContain("serp.competitors.compareSites.noMeasurements");
    expect(source).toContain("serp.competitors.compareSites.count");
  });

  it("scrolls sideways instead of clipping a wide table", () => {
    expect(source).toContain("overflow-x-auto");
    expect(source).not.toContain("prototype-card overflow-hidden");
  });
});
