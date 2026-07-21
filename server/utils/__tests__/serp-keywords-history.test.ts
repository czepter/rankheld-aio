import { describe, expect, it } from "vitest";
import { mergeRankAndClicksByDate } from "../serp-keywords";

describe("mergeRankAndClicksByDate", () => {
  it("left-joins GSC clicks onto every SERP-measured day, gaps stay null not 0", () => {
    const rankDays = [
      { date: "2026-07-16", rank: 6 },
      { date: "2026-07-17", rank: 5 },
    ];
    const clicksByDate = new Map([["2026-07-16", 12]]);

    const merged = mergeRankAndClicksByDate(rankDays, clicksByDate);

    expect(merged).toEqual([
      { date: "2026-07-16", exactRank: 6, gscClicks: 12 },
      { date: "2026-07-17", exactRank: 5, gscClicks: null },
    ]);
  });
});
