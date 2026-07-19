import { describe, expect, it } from "vitest";

import { summarizeCompetitor } from "../tracked-competitors";

describe("summarizeCompetitor", () => {
  it("averages position only over keywords where the competitor ranked", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 4 },
      { trackedKeywordCuid: "b", keyword: "b", rank: 10 },
      { trackedKeywordCuid: "c", keyword: "c", rank: null },
    ]);
    expect(result.avgPosition).toBe(7);
    expect(result.visibilityPct).toBeCloseTo(66.7, 1);
    expect(result.overlapCount).toBe(2);
  });

  it("returns null avgPosition and 0 visibility when the competitor never ranks", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: null },
    ]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });

  it("handles an empty keyword set without dividing by zero", () => {
    const result = summarizeCompetitor([]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });
});
