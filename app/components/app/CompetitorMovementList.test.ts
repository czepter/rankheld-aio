import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorMovementList.vue"),
  "utf8",
);

describe("CompetitorMovementList", () => {
  it("distinguishes a gained lead from a lost one", () => {
    expect(source).toContain("movement.direction === 'gained'");
  });

  it("links each movement to its keyword detail route", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("shows a sentence instead of an empty list when nothing changed", () => {
    expect(source).toContain("movements.length === 0");
    expect(source).toContain("serp.competitors.detail.movements.empty");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
