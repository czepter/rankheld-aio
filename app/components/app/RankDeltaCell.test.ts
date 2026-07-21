import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "RankDeltaCell.vue");

describe("RankDeltaCell", () => {
  it("treats rank change as lowerIsBetter (a smaller position number is an improvement)", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("lowerIsBetter: true");
    expect(source).toContain("metricChangeTone(");
    expect(source).toContain("formatTrendChange(");
  });
});
