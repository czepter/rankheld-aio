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
