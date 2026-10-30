import { describe, expect, it } from "vitest";

import {
  meanVisibilityWeight,
  unweightedVisibilityScore,
  visibilityScore,
  visibilityScoreFromWeights,
} from "../ranking-shapes";

describe("visibilityScore", () => {
  it("scores page-2 ranks above zero but far below page 1", () => {
    const pageTwo = visibilityScore([
      { rank: 11, volume: 20 },
      { rank: 18, volume: 20 },
    ]);
    expect(pageTwo.score).toBeGreaterThan(0);
    expect(pageTwo.score).toBeLessThan(
      visibilityScore([{ rank: 10, volume: 20 }]).score,
    );
  });

  it("scores rank 21+ as zero", () => {
    expect(visibilityScore([{ rank: 21, volume: 20 }]).score).toBe(0);
    expect(unweightedVisibilityScore([21, null])).toBe(0);
  });
});

describe("window visibility", () => {
  it("averages daily weights, not ranks, so the period matches the daily line", () => {
    // #5 and #40 average to rank 22.5 (weight 0), but the days score 22 and 0.
    const days = [5, 40];
    expect(meanVisibilityWeight(days)).toBe(11);
    expect(
      visibilityScoreFromWeights([
        { weight: meanVisibilityWeight(days), volume: 100 },
      ]).score,
    ).toBe(11);
    expect(unweightedVisibilityScore(days)).toBe(11);
  });
});
