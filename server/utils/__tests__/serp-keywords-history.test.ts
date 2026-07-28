import { describe, expect, it } from "vitest";
// Repointed (sub-project 5, workers-onto-service-layer): serp-keywords.ts is
// retired — mergeRankAndClicksByDate moved unchanged to
// server/services/serp/ranking-shapes.ts as part of sub-project 4.
import { mergeRankAndClicksByDate } from "../../services/serp/ranking-shapes";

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
