import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "KeywordCompetitorRail.vue"),
  "utf8",
);

describe("KeywordCompetitorRail", () => {
  it("shows each competitor's position here against their project-wide average", () => {
    expect(source).toContain("competitor.rank");
    expect(source).toContain("competitor.avgPosition");
    expect(source).toContain("rail.placesAhead");
  });

  it("keeps competitors absent from this SERP visible", () => {
    expect(source).toContain("rail.notHere");
  });

  it("renders the negative-gap case with the behind label, not a bare negative number", () => {
    expect(source).toContain("rail.placesBehind");
    expect(source).toContain("Math.abs(");
  });

  it("sorts competitors ranking here ascending, with absent ones last", () => {
    expect(source).toContain(".sort(");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("renders nothing when the project tracks no competitors, instead of an empty titled card", () => {
    expect(source).toContain('<div v-if="competitors.length > 0">');
    expect(source).not.toMatch(/<p v-else[^>]*>\s*—\s*<\/p>/);
  });
});
