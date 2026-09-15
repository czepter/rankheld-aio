import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "RankDeltaCell.vue");

describe("RankDeltaCell", () => {
  // `change` (see TrackedKeywordDto in shared/types/serp-rankings.ts) is
  // already signed for improvement — previousRank - currentRank, positive =
  // better. `lowerIsBetter: true` would flip that a second time and render
  // an improving rank as red; the component must NOT pass it.
  it("does not double-invert the already-signed change value", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).not.toContain("lowerIsBetter: true");
    expect(source).toContain("lowerIsBetter?: boolean");
    expect(source).toContain("metricChangeTone(");
    expect(source).toContain("formatTrendChange(");
  });

  it("uses real design-system classes, not the undefined text-up/text-down/tnum", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).not.toMatch(/\btext-up\b|\btext-down\b|\btnum\b/);
    expect(source).toContain("text-success");
    expect(source).toContain("text-destructive");
    expect(source).toContain("tabular-nums");
  });
});
