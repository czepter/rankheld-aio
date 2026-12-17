import { describe, expect, it } from "vitest";

import {
  axisFor,
  featureColors,
  runningTotal,
  spreadLabels,
} from "./spend-chart";

describe("axisFor", () => {
  it("takes four whole steps to a round maximum", () => {
    expect(axisFor(0)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    expect(axisFor(3)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    expect(axisFor(11)).toEqual({ max: 12, ticks: [0, 3, 6, 9, 12] });
    expect(axisFor(191)).toEqual({ max: 200, ticks: [0, 50, 100, 150, 200] });
    expect(axisFor(1204)).toEqual({
      max: 1600,
      ticks: [0, 400, 800, 1200, 1600],
    });
  });

  it("always holds the value", () => {
    for (const value of [1, 5, 17, 40, 99, 100, 101, 999, 12345]) {
      expect(axisFor(value).max).toBeGreaterThanOrEqual(value);
    }
  });
});

describe("runningTotal", () => {
  it("adds up from the first value", () => {
    expect(runningTotal([2, 0, 3])).toEqual([2, 2, 5]);
    expect(runningTotal([])).toEqual([]);
  });
});

describe("featureColors", () => {
  it("keeps a feature's colour whichever others are there", () => {
    const all = featureColors(["rank_tracking", "backlinks", "paa_live"]);
    const some = featureColors(["paa_live", "rank_tracking"]);
    expect(all.rank_tracking).toBe("var(--blue)");
    expect(all.backlinks).toBe("var(--orange)");
    expect(some.rank_tracking).toBe("var(--blue)");
    expect(some.paa_live).toBe("var(--orange)");
  });

  it("gives features it does not know a colour after the known ones", () => {
    const colors = featureColors(["new_thing", "rank_tracking"]);
    expect(colors.rank_tracking).toBe("var(--blue)");
    expect(colors.new_thing).toBe("var(--orange)");
  });
});

describe("spreadLabels", () => {
  it("leaves labels that have room", () => {
    expect(spreadLabels([20, 70], 14)).toEqual([20, 70]);
  });

  it("pushes touching labels apart and keeps the order", () => {
    const [low, high] = spreadLabels([50, 52], 14);
    expect(high! - low!).toBeGreaterThanOrEqual(14);
    expect(low).toBe(50);
  });

  it("moves a stack that would leave the top back down", () => {
    const placed = spreadLabels([95, 98], 14);
    expect(Math.max(...placed)).toBeLessThanOrEqual(100);
    expect(Math.abs(placed[1]! - placed[0]!)).toBeGreaterThanOrEqual(14);
  });
});
