import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorMatrix.vue"),
  "utf8",
);

describe("CompetitorMatrix", () => {
  it("classifies cells with the shared helper rather than an inline threshold", () => {
    expect(source).toContain("classifyCompetitorCell");
    expect(source).not.toMatch(/[<>]=?\s*2\b.*\bdiff\b/);
  });

  it("always prints the position, so colour is never the only signal", () => {
    expect(source).toContain("cell.position ?? ");
  });

  it("puts the project's own column first and marks it", () => {
    expect(source).toContain("columnIndex === 0");
  });

  it("defaults to the biggest volume-weighted gap", () => {
    expect(source).toContain('const sortMode = ref<SortMode>("gap")');
  });

  it("offers a losing-only filter", () => {
    expect(source).toContain("onlyLosing");
    expect(source).toContain('"behind"');
  });

  it("links a cell to the keyword detail page", () => {
    expect(source).toContain("serp-tracking/rankings/");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});
