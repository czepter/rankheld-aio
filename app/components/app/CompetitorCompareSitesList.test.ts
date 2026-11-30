import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorCompareSitesList.vue"),
  "utf8",
);

describe("CompetitorCompareSitesList", () => {
  it("tells no measurement apart from never in the block", () => {
    expect(source).toContain('v-if="measuredDays === 0"');
    expect(source).toContain(
      "serp.competitors.detail.compareSites.noMeasurements",
    );
    expect(source).toContain('v-else-if="keywords.length === 0"');
    expect(source).toContain("serp.competitors.detail.compareSites.empty");
  });

  it("links each keyword to its ranking page", () => {
    expect(source).toContain("<NuxtLink");
    expect(source).toContain("localePath(");
    expect(source).toContain("/serp-tracking/rankings/${cuid}");
  });

  it("scrolls sideways and wraps long keywords instead of clipping them", () => {
    expect(source).toContain("overflow-x-auto");
    expect(source).toContain("break-words");
    expect(source).not.toContain("truncate");
  });

  it("shows a dash for an unknown position", () => {
    expect(source).toContain('entry.position ?? "—"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
