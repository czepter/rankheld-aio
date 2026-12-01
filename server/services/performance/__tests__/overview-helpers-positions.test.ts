import { describe, expect, it } from "vitest";

import {
  buildTopQueries,
  calculatePositionChange,
  calculateRecentAndPreviousPosition,
} from "#server/services/performance/overview-helpers";

describe("calculateRecentAndPreviousPosition", () => {
  it("returns both weighted positions, rounded to one decimal", () => {
    // SQL sums arrive as strings.
    expect(
      calculateRecentAndPreviousPosition("980", "100", "1421", "100"),
    ).toEqual({ recent: 9.8, previous: 14.2 });
  });

  it("is null for a window without data", () => {
    expect(calculateRecentAndPreviousPosition(0, 0, 142, 10)).toEqual({
      recent: null,
      previous: 14.2,
    });
    expect(calculateRecentAndPreviousPosition(98, 10, null, null)).toEqual({
      recent: 9.8,
      previous: null,
    });
  });

  it("describes the same movement as calculatePositionChange", () => {
    const sums = [980, 100, 1420, 100] as const;
    const { recent, previous } = calculateRecentAndPreviousPosition(...sums);

    expect(calculatePositionChange(...sums)).toBe(4.4);
    expect(previous! - recent!).toBeCloseTo(4.4);
  });
});

describe("buildTopQueries positions", () => {
  const row = {
    query: "serp tracking",
    clicks: 10,
    impressions: 100,
    position: 9.8,
    recentWeightedPositionTotal: 980,
    recentWeightTotal: 100,
    previousWeightedPositionTotal: 1420,
    previousWeightTotal: 100,
  };

  it("adds before and after to each query, null on the anonymized row", () => {
    const [named, anonymized] = buildTopQueries(
      [row],
      new Map(),
      "(anonymized)",
      "(anonymized)",
      1,
      5,
      (query) => query,
    );

    expect(named).toMatchObject({
      recentPosition: 9.8,
      previousPosition: 14.2,
    });
    expect(anonymized).toMatchObject({
      isSynthetic: true,
      recentPosition: null,
      previousPosition: null,
    });
  });
});
