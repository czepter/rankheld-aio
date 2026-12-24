import { describe, expect, it, vi } from "vitest";

import { loadRankStates } from "#server/services/recommendations/rank-states";

const day = {
  keyword: "k",
  measuredAt: "2026-12-20",
  previousRank: 4,
  weekAgoRank: 4,
  aboveCount: null,
  localPack: false,
};

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listRankStates: async () => [
    // Both stored `ok` at 50 although the list of unit 1 ended at 30.
    {
      ...day,
      cuid: "a",
      serpKeywordId: 1,
      rank: null,
      resultCount: 30,
      seResultsCount: 900,
    },
    {
      ...day,
      cuid: "b",
      serpKeywordId: 2,
      rank: null,
      resultCount: 50,
      seResultsCount: 900,
    },
  ],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async () =>
    [1, 2].map((serpKeywordId) => ({
      serpKeywordId,
      date: "2026-12-20",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
    })),
}));
vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map([[7, 50]]),
}));

describe("loadRankStates", () => {
  it("marks a rank unknown when the list ended before the depth", async () => {
    const states = await loadRankStates(7, "a.de", new Date("2026-12-20"));

    expect(
      states.map(({ cuid, rankKnown, checkedDepth }) => ({
        cuid,
        rankKnown,
        checkedDepth,
      })),
    ).toEqual([
      { cuid: "a", rankKnown: false, checkedDepth: 30 },
      { cuid: "b", rankKnown: true, checkedDepth: 50 },
    ]);
  });
});
