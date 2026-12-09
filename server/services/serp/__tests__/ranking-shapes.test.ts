import { describe, expect, it } from "vitest";

import {
  aggregateRankHistory,
  latestMonthlySearches,
  meanVisibilityWeight,
  normalizeCompetition,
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

describe("aggregateRankHistory found rate", () => {
  it("counts measured and found days without changing the position values", () => {
    // Unsorted, with misses in between: the counts see every row, the
    // position values only the ranked ones.
    expect(
      aggregateRankHistory([
        { date: "2026-07-04", rank: 3 },
        { date: "2026-07-01", rank: 8 },
        { date: "2026-07-03", rank: null },
        { date: "2026-07-05", rank: 6 },
        { date: "2026-07-02", rank: null },
      ]),
    ).toEqual({
      bestPosition: 3,
      bestPositionDate: "2026-07-04",
      worstPosition: 8,
      worstPositionDate: "2026-07-01",
      avgPosition: 5.7,
      current: 6,
      change: -3,
      measuredDays: 5,
      foundDays: 3,
    });
  });

  it("keeps current on the latest ranked day when the newest day is a miss", () => {
    const result = aggregateRankHistory([
      { date: "2026-07-01", rank: 12 },
      { date: "2026-07-02", rank: 9 },
      { date: "2026-07-03", rank: null },
    ]);

    expect(result.current).toBe(9);
    expect(result.change).toBe(3);
    expect(result.measuredDays).toBe(3);
    expect(result.foundDays).toBe(2);
  });

  it("reports measured days with zero finds for an all-miss window", () => {
    expect(
      aggregateRankHistory([
        { date: "2026-07-01", rank: null },
        { date: "2026-07-02", rank: null },
        { date: "2026-07-03", rank: null },
      ]),
    ).toEqual({
      bestPosition: null,
      bestPositionDate: null,
      worstPosition: null,
      worstPositionDate: null,
      avgPosition: null,
      current: null,
      change: null,
      measuredDays: 3,
      foundDays: 0,
    });
  });

  it("reports zero of zero for an empty window", () => {
    const result = aggregateRankHistory([]);

    expect(result.measuredDays).toBe(0);
    expect(result.foundDays).toBe(0);
    expect(result.avgPosition).toBeNull();
  });
});

describe("latestMonthlySearches", () => {
  const month = (year: number, m: number, searchVolume: unknown = m * 10) => ({
    year,
    month: m,
    searchVolume,
  });

  it("returns the latest 12 months, oldest first", () => {
    const entries = [];
    for (let m = 12; m >= 1; m--) entries.push(month(2025, m));
    for (let m = 3; m >= 1; m--) entries.push(month(2026, m));
    const result = latestMonthlySearches(entries);
    expect(result).toHaveLength(12);
    expect(result[0]).toEqual({ year: 2025, month: 4, searchVolume: 40 });
    expect(result[11]).toEqual({ year: 2026, month: 3, searchVolume: 30 });
  });

  it("keeps null volumes and skips malformed entries", () => {
    expect(
      latestMonthlySearches([
        month(2026, 2, null),
        month(2026, 1, 7),
        { year: "2026", month: 3, searchVolume: 1 },
        null,
      ]),
    ).toEqual([
      { year: 2026, month: 1, searchVolume: 7 },
      { year: 2026, month: 2, searchVolume: null },
    ]);
  });

  it("is empty for missing data", () => {
    expect(latestMonthlySearches(null)).toEqual([]);
    expect(latestMonthlySearches({})).toEqual([]);
  });
});

describe("normalizeCompetition", () => {
  it("accepts the three labels case-insensitively and nothing else", () => {
    expect(normalizeCompetition("HIGH")).toBe("HIGH");
    expect(normalizeCompetition("medium")).toBe("MEDIUM");
    expect(normalizeCompetition(" Low ")).toBe("LOW");
    expect(normalizeCompetition("UNSPECIFIED")).toBeNull();
    expect(normalizeCompetition(null)).toBeNull();
    expect(normalizeCompetition(3)).toBeNull();
  });
});
