import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "PrototypeTrendChart.vue");

describe("PrototypeTrendChart exactRank handling", () => {
  it("inverts exactRank the same way as position", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain(
      'metric.key === "position" || metric.key === "exactRank"',
    );
  });

  it("fixes the exactRank domain at 1-100", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toMatch(/exactRank[\s\S]{0,80}minValue:\s*1/);
    expect(source).toMatch(/exactRank[\s\S]{0,120}maxValue:\s*100/);
  });
});

describe("PrototypeTrendChart dateRangeLabel default", () => {
  it("has no fabricated default date range — an omitted label must not render a fake date", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).not.toContain("1. Mrz - 28. Mai 2025");
  });
});
