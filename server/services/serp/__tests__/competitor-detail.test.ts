import { beforeEach, describe, expect, it, vi } from "vitest";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as depthService from "#server/services/serp/depth";
import { buildCompetitorDetail } from "../competitor-detail";
import type { CoverageMeasurement } from "../coverage";

type RankingFixtureRow = {
  serpKeywordId: number;
  date: string;
  items: { rank: number; domain: string; url: string; title: string }[];
  seResultsCount: number | null;
  featureItems?: unknown[];
};

const state = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitors: [] as { cuid: string; domain: string; label: string | null }[],
  keywordRows: [] as {
    id: number;
    keyword: string;
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    fetchFrequency: string;
  }[],
  volumeRows: [] as {
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    searchVolume: number;
  }[],
  rankings: [] as RankingFixtureRow[],
  measurements: [] as CoverageMeasurement[],
}));

vi.mock("#server/db", () => ({
  db: {},
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => state.tracked),
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => state.competitors),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => state.keywordRows),
  findVolumesByNormalizedKeywords: vi.fn(async () => state.volumeRows),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], from: string, to: string) =>
      state.rankings
        .filter((r) => r.date >= from && r.date <= to)
        .map((r) => ({ ...r, featureItems: r.featureItems ?? [] })),
  ),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], from: string, to: string) =>
      state.rankings
        .filter((r) => r.date >= from && r.date <= to)
        .map(({ featureItems: _f, ...rest }) => rest),
  ),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async (_ids: number[], from: string, to: string) =>
    state.measurements.filter((m) => m.date >= from && m.date <= to),
  ),
}));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: vi.fn(async () => 100),
}));

const makeItems = (ownRank: number | null, rivalRank: number | null) => [
  ...(ownRank !== null
    ? [
        {
          rank: ownRank,
          domain: "www.own-site.de",
          url: "https://www.own-site.de/p",
          title: "Own",
        },
      ]
    : []),
  ...(rivalRank !== null
    ? [
        {
          rank: rivalRank,
          domain: "rival-a.de",
          url: "https://rival-a.de/p",
          title: "Rival A",
        },
      ]
    : []),
];

function seedDetailFixture() {
  state.competitors = [
    { cuid: "comp_1", domain: "rival-a.de", label: "Rival A" },
  ];
  state.tracked = [
    { cuid: "kw_1", keyword: "hochzeit", serpKeywordId: 1, active: true },
    { cuid: "kw_2", keyword: "portrait", serpKeywordId: 2, active: true },
  ];
  state.keywordRows = [
    {
      id: 1,
      keyword: "hochzeit",
      normalizedKeyword: "hochzeit",
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: "high",
    },
    {
      id: 2,
      keyword: "portrait",
      normalizedKeyword: "portrait",
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: "medium",
    },
  ];
  state.volumeRows = [
    {
      normalizedKeyword: "hochzeit",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 1200,
    },
    {
      normalizedKeyword: "portrait",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 800,
    },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  state.tracked = [];
  state.competitors = [];
  state.keywordRows = [];
  state.volumeRows = [];
  state.rankings = [];
  state.measurements = [];
});

describe("buildCompetitorDetail overlap deduplication", () => {
  it("queries disjoint ranges and merges coverage on compare: 'previous' while carrying lookback rows", async () => {
    seedDetailFixture();
    // kw_2 (weekly) measured on 2026-02-27 inside comparison window + current lookback;
    // must carry onto 2026-03-02 without Query 1 fetching February.
    state.rankings = [
      {
        serpKeywordId: 1,
        date: "2026-02-26",
        items: makeItems(6, 3),
        seResultsCount: 500,
      },
      {
        serpKeywordId: 2,
        date: "2026-02-27",
        items: makeItems(5, 2),
        seResultsCount: 500,
        featureItems: [
          {
            type: "compare_sites",
            domain: "rival-a.de",
            rank: 1,
          },
        ],
      },
      {
        serpKeywordId: 1,
        date: "2026-03-02",
        items: makeItems(1, 5),
        seResultsCount: 500,
        featureItems: [
          {
            type: "compare_sites",
            domain: "rival-a.de",
            rank: 1,
          },
        ],
      },
    ];

    const detail = await buildCompetitorDetail(
      1,
      "https://own-site.de",
      "comp_1",
      {
        startDate: "2026-03-01",
        endDate: "2026-03-05",
        compare: "previous",
      },
    );

    expect(detail).not.toBeNull();
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledTimes(1);
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2], "2026-03-01", "2026-03-05", 1);
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledTimes(1);
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2], "2026-01-24", "2026-02-28", 1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledWith(
      [1, 2],
      "2026-01-24",
      "2026-03-05",
      1,
    );
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);

    // Carried kw_2 (own=5, rival=2 -> behind) + kw_1 (own=1, rival=5 -> ahead) => 1 own win, 1 rival win.
    expect(detail!.asOf).toBe("2026-03-02");
    expect(detail!.duel.headToHead).toEqual({
      ownWins: 1,
      rivalWins: 1,
      ties: 0,
    });
    expect(detail!.duel.visibility.ownDeltaVsComparison).not.toBeNull();
    expect(detail!.movements).toEqual([
      expect.objectContaining({
        cuid: "kw_1",
        direction: "gained",
        ownFrom: 6,
        ownTo: 1,
        rivalFrom: 3,
        rivalTo: 5,
      }),
    ]);
    // compare_sites reflects only current-window rows (2026-03-02).
    expect(detail!.compareSites.compareSitesDays).toBe(1);
    expect(detail!.compareSites.measuredDays).toBe(1);
  });

  it("keeps 2 bounded coverage queries and 1 depth lookup on disjoint compare: 'year'", async () => {
    seedDetailFixture();
    state.rankings = [
      {
        serpKeywordId: 1,
        date: "2025-03-10",
        items: makeItems(6, 3),
        seResultsCount: 500,
      },
      {
        serpKeywordId: 1,
        date: "2026-03-10",
        items: makeItems(2, 4),
        seResultsCount: 500,
      },
    ];

    await buildCompetitorDetail(1, "https://own-site.de", "comp_1", {
      startDate: "2026-03-01",
      endDate: "2026-03-28",
      compare: "year",
    });

    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2], "2026-01-29", "2026-03-28", 1);
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2], "2025-01-29", "2025-03-28", 1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(2);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenNthCalledWith(
      1,
      [1, 2],
      "2026-01-29",
      "2026-03-28",
      1,
    );
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenNthCalledWith(
      2,
      [1, 2],
      "2025-01-29",
      "2025-03-28",
      1,
    );
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);
  });

  it("preserves featureItems across [startDate, endDate] on >365d compare: 'year'", async () => {
    seedDetailFixture();
    state.rankings = [
      {
        serpKeywordId: 1,
        date: "2025-02-01",
        items: makeItems(4, 2),
        seResultsCount: 500,
        featureItems: [
          {
            type: "compare_sites",
            domain: "rival-a.de",
            rank: 1,
          },
        ],
      },
      {
        serpKeywordId: 1,
        date: "2026-02-01",
        items: makeItems(3, 2),
        seResultsCount: 500,
        featureItems: [],
      },
    ];

    const detail = await buildCompetitorDetail(
      1,
      "https://own-site.de",
      "comp_1",
      {
        startDate: "2025-01-01",
        endDate: "2026-03-05",
        compare: "year",
      },
    );

    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2], "2024-12-01", "2026-03-05", 1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(1);
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);
    expect(detail!.compareSites.compareSitesDays).toBe(1);
    expect(detail!.compareSites.measuredDays).toBe(2);
  });
});
