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
    // All stored `ok` at 50 although the list of unit 1 ended at 20 and that
    // of unit 3 at 30.
    {
      ...day,
      cuid: "a",
      serpKeywordId: 1,
      rank: null,
      resultCount: 20,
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
    {
      ...day,
      cuid: "c",
      serpKeywordId: 3,
      rank: null,
      resultCount: 30,
      seResultsCount: 900,
    },
  ],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async () =>
    [1, 2, 3].map((serpKeywordId) => ({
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
  // RANKH-169: one that reached Platz 30 counts as checked to 30.
  it("marks a rank unknown when the list ended before the depth", async () => {
    const states = await loadRankStates(7, "a.de", new Date("2026-12-20"));

    expect(
      states.map(({ cuid, rankKnown, checkedDepth }) => ({
        cuid,
        rankKnown,
        checkedDepth,
      })),
    ).toEqual([
      { cuid: "a", rankKnown: false, checkedDepth: 20 },
      { cuid: "b", rankKnown: true, checkedDepth: 50 },
      { cuid: "c", rankKnown: true, checkedDepth: 30 },
    ]);
  });
});
