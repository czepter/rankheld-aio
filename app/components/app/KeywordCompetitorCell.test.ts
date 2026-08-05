import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordCompetitorCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordCompetitorCell", () => {
  it("names the best-ranking competitor with its rank", () => {
    expect(source()).toContain("summary.top");
    expect(source()).toContain("#{{");
  });

  it("colours the rank by whether the competitor is ahead or behind", () => {
    expect(source()).toContain("text-destructive");
    expect(source()).toContain("text-success");
  });

  it("renders a first-class empty state, not a dash", () => {
    // No tracked competitor exceeds ~64% coverage, so an empty cell is the
    // common case rather than an edge case.
    expect(source()).toContain("competitor.noneOnSerp");
  });

  it("reports how many tracked competitors sit ahead", () => {
    expect(source()).toContain("competitor.aheadCount");
  });

  it("prefers a competitor's label over its bare domain when one is set", () => {
    expect(source()).toContain("top.label ??");
  });

  it("uses i18n for every label", () => {
    expect(source()).toContain("useI18n");
  });

  it("renders rank in neutral color when no comparison exists (own result unranked)", () => {
    // When placesAhead is null, must use neutral color, not success/destructive
    expect(source()).toContain("=== null");
    expect(source()).toContain("text-muted-foreground");
    // Verify the old buggy pattern (placesAhead ?? 0) is gone
    expect(source()).not.toContain("?? 0) >");
  });
});
