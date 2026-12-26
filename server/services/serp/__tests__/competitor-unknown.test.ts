import { describe, expect, it, vi } from "vitest";

// RANKH-115: own.de is missing from a list that ended at 20 of 50, before
// Platz 30 (RANKH-169).
const items = Array.from({ length: 20 }, (_, i) => {
  const domain = i === 2 ? "rival.de" : `other${i}.de`;
  return { rank: i + 1, url: `https://${domain}/`, domain, title: domain };
});
const rows = async () => [
  {
    serpKeywordId: 1,
    date: "2026-07-30",
    items,
    featureItems: [],
    seResultsCount: null,
  },
];

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map([[1, 50]]),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: async () => [
    { cuid: "kw", keyword: "kw", serpKeywordId: 1, active: true },
  ],
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [{ cuid: "c", domain: "rival.de", label: null }],
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async () => [
    {
      id: 1,
      normalizedKeyword: "kw",
      locationCode: 2276,
      languageCode: "de",
    },
  ],
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async () => [
    {
      serpKeywordId: 1,
      date: "2026-07-30",
      status: "partial",
      depthRequested: 50,
      depthFetched: 20,
    },
  ],
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: rows,
  listDateItemsBySerpKeywordIdsInRange: rows,
}));

const { buildCompetitorBoard } = await import("../competitor-board");
const { buildCompetitorDetail } = await import("../competitor-detail");

const FILTERS = {
  startDate: "2026-07-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

describe("an unknown own position", () => {
  it("is marked in the matrix and is no gap", async () => {
    const board = await buildCompetitorBoard(1, "https://own.de/", FILTERS);

    expect(board.matrix.cells).toEqual([[null, 3]]);
    expect(board.matrix.unknown).toEqual([[true, false]]);
    expect(board.matrix.keywords[0]!.gapScore).toBe(0);
    expect(board.meta.measurementDepth).toBe(50);
  });

  it("is marked in the competitor's duel table and is no gap", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://own.de/",
      "c",
      FILTERS,
    );

    expect(detail.keywords[0]).toMatchObject({
      ownUnknown: true,
      rivalUnknown: false,
      gap: null,
      gapScore: 0,
    });
  });
});
