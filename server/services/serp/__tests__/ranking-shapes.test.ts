import { describe, expect, it } from "vitest";

import { unweightedVisibilityScore, visibilityScore } from "../ranking-shapes";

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
