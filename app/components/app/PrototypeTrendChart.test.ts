import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "PrototypeTrendChart.vue");

describe("PrototypeTrendChart exactRank handling", () => {
  it("reads axis inversion from the metric registry", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("m.inverted === true");
  });

  it("reads fixed domain from the metric registry", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("m.domain");
    expect(source).toContain("minValue: m.domain.min");
    expect(source).toContain("maxValue: m.domain.max");
  });
});

describe("PrototypeTrendChart dateRangeLabel default", () => {
  it("has no fabricated default date range — an omitted label must not render a fake date", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).not.toContain("1. Mrz - 28. Mai 2025");
  });
});
