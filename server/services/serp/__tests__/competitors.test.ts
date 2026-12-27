import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  latestSerpItemsByKeyword,
  resolveCompetitorRanking,
  summarizeCompetitor,
} from "#server/services/serp/competitors";

const {
  listTrackedByProjectMock,
  listLatestItemsMock,
  listBySerpKeywordIdsMock,
  findSerpKeywordsByIdsMock,
  findVolumesMock,
  loadCoverageMock,
} = vi.hoisted(() => ({
  listTrackedByProjectMock: vi.fn(),
  listLatestItemsMock: vi.fn(),
  listBySerpKeywordIdsMock: vi.fn(),
  findSerpKeywordsByIdsMock: vi.fn(),
  findVolumesMock: vi.fn(),
  loadCoverageMock: vi.fn(),
}));

vi.mock("#server/db", () => ({
  db: {},
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: listTrackedByProjectMock,
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listLatestItemsBySerpKeywordIds: listLatestItemsMock,
  listBySerpKeywordIds: listBySerpKeywordIdsMock,
  recentRankingsLowerBound: () => "2026-09-28",
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: findSerpKeywordsByIdsMock,
  findVolumesByNormalizedKeywords: findVolumesMock,
}));

vi.mock("#server/services/serp/coverage", () => ({
  loadCoverage: loadCoverageMock,
}));

describe("latestSerpItemsByKeyword", () => {
  beforeEach(() => {
    listTrackedByProjectMock.mockReset();
    listLatestItemsMock.mockReset();
    listBySerpKeywordIdsMock.mockReset();
    findSerpKeywordsByIdsMock.mockReset();
    findVolumesMock.mockReset();
    loadCoverageMock.mockReset();
  });

  it("returns an empty map without querying rankings when no active tracked keywords exist", async () => {
    listTrackedByProjectMock.mockResolvedValueOnce([
      {
        cuid: "kw-paused",
        keyword: "paused",
        serpKeywordId: 10,
        active: false,
      },
    ]);

    const result = await latestSerpItemsByKeyword(42);

    expect(result.size).toBe(0);
    expect(listLatestItemsMock).not.toHaveBeenCalled();
    expect(listBySerpKeywordIdsMock).not.toHaveBeenCalled();
  });

  it("uses listLatestItemsBySerpKeywordIds (not listBySerpKeywordIds) and respects spend-withheld fallback day", async () => {
    listTrackedByProjectMock.mockResolvedValueOnce([
      { cuid: "kw-1", keyword: "heizoel", serpKeywordId: 101, active: true },
      { cuid: "kw-2", keyword: "pellets", serpKeywordId: 102, active: true },
      {
        cuid: "kw-off",
        keyword: "inactive",
        serpKeywordId: 103,
        active: false,
      },
    ]);

    // Keyword 101's newest day (2026-12-27) was spend-withheld, so DISTINCT ON + visibleTo
    // returns its newest visible day (2026-12-25); keyword 102 returns 2026-12-27.
    listLatestItemsMock.mockResolvedValueOnce([
      {
        serpKeywordId: 101,
        date: "2026-12-25",
        items: [
          {
            rank: 4,
            domain: "www.rival.de",
            url: "https://www.rival.de/heizoel",
            title: "Rival Heizoel",
          },
        ],
        seResultsCount: 5000,
      },
      {
        serpKeywordId: 102,
        date: "2026-12-27",
        items: [
          {
            rank: 2,
            domain: "rival.de",
            url: "https://rival.de/pellets",
            title: "Rival Pellets",
          },
        ],
        seResultsCount: 8000,
      },
    ]);

    findSerpKeywordsByIdsMock.mockResolvedValueOnce([
      {
        id: 101,
        normalizedKeyword: "heizoel",
        locationCode: 2276,
        languageCode: "de",
      },
      {
        id: 102,
        normalizedKeyword: "pellets",
        locationCode: 2276,
        languageCode: "de",
      },
    ]);

    findVolumesMock.mockResolvedValueOnce([
      {
        normalizedKeyword: "heizoel",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1200,
      },
      {
        normalizedKeyword: "pellets",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 800,
      },
    ]);

    const coverageSpy = vi.fn().mockReturnValue({ complete: true });
    loadCoverageMock.mockResolvedValueOnce({
      coverage: coverageSpy,
      measurementDepth: 100,
      measurements: [],
    });

    const byKeyword = await latestSerpItemsByKeyword(42);

    expect(listBySerpKeywordIdsMock).not.toHaveBeenCalled();
    expect(listLatestItemsMock).toHaveBeenCalledWith(
      [101, 102],
      "2026-09-28",
      42,
    );
    expect(loadCoverageMock).toHaveBeenCalledWith(
      42,
      [101, 102],
      "2026-12-25",
      "2026-12-27",
    );
    expect(coverageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        serpKeywordId: 101,
        date: "2026-12-25",
        seResultsCount: 5000,
        resultCount: 1,
      }),
    );

    const rankings = resolveCompetitorRanking(byKeyword, "rival.de");
    expect(rankings).toEqual([
      {
        trackedKeywordCuid: "kw-1",
        keyword: "heizoel",
        rank: 4,
        volume: 1200,
      },
      {
        trackedKeywordCuid: "kw-2",
        keyword: "pellets",
        rank: 2,
        volume: 800,
      },
    ]);

    expect(summarizeCompetitor(rankings)).toMatchObject({
      avgPosition: 3,
      coveragePct: 100,
      overlapCount: 2,
      visibilityWeighted: true,
    });
  });
});
