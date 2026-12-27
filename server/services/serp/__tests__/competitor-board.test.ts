import { beforeEach, describe, expect, it, vi } from "vitest";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as depthService from "#server/services/serp/depth";
import {
  buildCompetitorBoard,
  firstRankByDomain,
  getOwnDomainVisibilityDays,
  rankRows,
} from "../competitor-board";
import type { CoverageMeasurement } from "../coverage";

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
  currentRows: [] as {
    serpKeywordId: number;
    date: string;
    items: { rank: number; domain: string; url: string; title: string }[];
    seResultsCount: number | null;
    featureItems: unknown[];
  }[],
  comparisonRows: [] as {
    serpKeywordId: number;
    date: string;
    items: { rank: number; domain: string; url: string; title: string }[];
    seResultsCount: number | null;
  }[],
  currentMeasurements: [] as CoverageMeasurement[],
  comparisonMeasurements: [] as CoverageMeasurement[],
  allRankings: null as
    | {
        serpKeywordId: number;
        date: string;
        items: { rank: number; domain: string; url: string; title: string }[];
        seResultsCount: number | null;
        featureItems?: unknown[];
      }[]
    | null,
  allMeasurements: null as CoverageMeasurement[] | null,
  ownPositionRows: [] as {
    serpKeywordId: number;
    date: string;
    resultCount: number;
    seResultsCount: number | null;
    own: {
      rank: number | null;
      url: string | null;
      title: string | null;
      duplicateUrls: string[];
    };
  }[],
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
      state.allRankings
        ? state.allRankings
            .filter((r) => r.date >= from && r.date <= to)
            .map((r) => ({ ...r, featureItems: r.featureItems ?? [] }))
        : state.currentRows,
  ),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], from: string, to: string) =>
      state.allRankings
        ? state.allRankings
            .filter((r) => r.date >= from && r.date <= to)
            .map(({ featureItems: _f, ...rest }) => rest)
        : state.comparisonRows,
  ),
  listItemsByUnitDates: vi.fn(
    async (pairs: readonly { serpKeywordId: number; date: string }[]) => {
      if (!state.allRankings) return [];
      const wanted = new Set(pairs.map((p) => `${p.serpKeywordId}|${p.date}`));
      return state.allRankings
        .filter((r) => wanted.has(`${r.serpKeywordId}|${r.date}`))
        .map(({ featureItems: _f, ...rest }) => rest);
    },
  ),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async (_ids: number[], from: string, to: string) =>
    state.allMeasurements
      ? state.allMeasurements.filter((m) => m.date >= from && m.date <= to)
      : to >= "2026-03-01"
        ? state.currentMeasurements
        : state.comparisonMeasurements,
  ),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: vi.fn(
    async (_ids: number[], _domain: string, from: string, to: string) =>
      state.ownPositionRows.filter((r) => r.date >= from && r.date <= to),
  ),
}));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: vi.fn(async () => 100),
}));
vi.mock("#server/services/research/project-context", () => ({
  getCompetitorLimit: vi.fn(async () => 10),
}));
vi.mock("#server/services/serp/own-positions", () => ({
  completeOwnPositions: vi.fn(async (rows: unknown) => rows),
  ownPositionDomain: vi.fn((d: string) => d),
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.tracked = [];
  state.competitors = [];
  state.keywordRows = [];
  state.volumeRows = [];
  state.currentRows = [];
  state.comparisonRows = [];
  state.currentMeasurements = [];
  state.comparisonMeasurements = [];
  state.allRankings = null;
  state.allMeasurements = null;
  state.ownPositionRows = [];
});

describe("firstRankByDomain and rankRows", () => {
  it("preserves exact first-match semantics across www/case/URL variants", () => {
    const items = [
      {
        rank: 2,
        domain: "WWW.Rival.DE",
        url: "https://www.rival.de/a",
        title: "First hit",
      },
      {
        rank: 7,
        domain: "rival.de",
        url: "https://rival.de/b",
        title: "Second hit",
      },
      {
        rank: 4,
        domain: "https://www.own-site.de/path",
        url: "https://www.own-site.de/path",
        title: "Own URL form",
      },
      {
        rank: 15,
        domain: "own-site.de",
        url: "https://own-site.de/other",
        title: "Own second hit",
      },
    ];

    const byDomain = firstRankByDomain(items);
    expect(byDomain.get("rival.de")).toBe(2);
    expect(byDomain.get("own-site.de")).toBe(4);
    expect(byDomain.has("missing.de")).toBe(false);
  });

  it("distinguishes unranked (complete list) from unknown (incomplete list)", () => {
    const rows = [
      {
        serpKeywordId: 1,
        date: "2026-03-10",
        items: [
          {
            rank: 3,
            domain: "www.own-site.de",
            url: "https://www.own-site.de/",
            title: "Own",
          },
        ],
        seResultsCount: 1000,
      },
      {
        serpKeywordId: 2,
        date: "2026-03-10",
        items: [
          {
            rank: 5,
            domain: "rival.de",
            url: "https://rival.de/",
            title: "Rival",
          },
        ],
        seResultsCount: 1000,
      },
    ];

    const coverage = vi.fn((row: { serpKeywordId: number }) =>
      row.serpKeywordId === 1
        ? { complete: true, checkedDepth: 100 }
        : { complete: false, checkedDepth: 10 },
    );

    const ranked = rankRows(rows, ["own-site.de", "rival.de"], coverage);
    expect(coverage).toHaveBeenCalledTimes(2);

    // Complete list: absent domain gets explicit null.
    expect(ranked[0]!.ranks.get("own-site.de")).toBe(3);
    expect(ranked[0]!.ranks.has("rival.de")).toBe(true);
    expect(ranked[0]!.ranks.get("rival.de")).toBeNull();

    // Incomplete list: absent domain has no map entry (unknown).
    expect(ranked[1]!.ranks.has("own-site.de")).toBe(false);
    expect(ranked[1]!.ranks.get("rival.de")).toBe(5);
  });
});

describe("buildCompetitorBoard", () => {
  function seedBoardFixture() {
    state.competitors = [
      { cuid: "comp_1", domain: "rival-a.de", label: "Rival A" },
      { cuid: "comp_2", domain: "rival-b.de", label: null },
    ];
    state.tracked = [
      { cuid: "kw_1", keyword: "hochzeit", serpKeywordId: 1, active: true },
      { cuid: "kw_2", keyword: "portrait", serpKeywordId: 2, active: true },
      { cuid: "kw_3", keyword: "studio", serpKeywordId: 3, active: true },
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
      {
        id: 3,
        keyword: "studio",
        normalizedKeyword: "studio",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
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
      {
        normalizedKeyword: "studio",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 400,
      },
    ];

    const makeItems = (ownRank: number | null, rivalARank: number | null) => [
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
      ...(rivalARank !== null
        ? [
            {
              rank: rivalARank,
              domain: "rival-a.de",
              url: "https://rival-a.de/p",
              title: "Rival A",
            },
          ]
        : []),
      {
        rank: 12,
        domain: "rival-b.de",
        url: "https://rival-b.de/p",
        title: "Rival B",
      },
    ];

    // Keyword 2 (weekly) was measured on 2026-03-01 and carries forward to 2026-03-04.
    state.currentRows = [
      {
        serpKeywordId: 1,
        date: "2026-03-02",
        items: makeItems(3, 1),
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 2,
        date: "2026-03-01",
        items: makeItems(5, 2),
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 3,
        date: "2026-03-02",
        items: makeItems(8, 4),
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 1,
        date: "2026-03-03",
        items: makeItems(2, 1),
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 3,
        date: "2026-03-03",
        items: makeItems(6, 5),
        seResultsCount: 500,
        featureItems: [],
      },
    ];
    // On 2026-03-04, kw 1 had a failed measurement (no row), while weekly kw 2
    // carries forward onto 2026-03-04, advancing lastMeasuredAt to 2026-03-04.
    state.currentMeasurements = [
      {
        serpKeywordId: 1,
        date: "2026-03-04",
        status: "failed",
        depthRequested: 100,
        depthFetched: null,
      },
    ];

    state.comparisonRows = [
      {
        serpKeywordId: 1,
        date: "2026-02-26",
        items: makeItems(4, 2),
        seResultsCount: 500,
      },
      {
        serpKeywordId: 2,
        date: "2026-02-25",
        items: makeItems(7, 3),
        seResultsCount: 500,
      },
      {
        serpKeywordId: 3,
        date: "2026-02-26",
        items: makeItems(9, 6),
        seResultsCount: 500,
      },
    ];
  }

  it("keeps series, ranking, ownOnDay, and meta (including carried lastMeasuredAt) bit-for-bit identical when includeMatrix is false", async () => {
    seedBoardFixture();
    const filters = {
      startDate: "2026-03-01",
      endDate: "2026-03-05",
      compare: "previous" as const,
    };

    const fullDefault = await buildCompetitorBoard(
      1,
      "https://own-site.de",
      filters,
    );
    const fullExplicit = await buildCompetitorBoard(
      1,
      "https://own-site.de",
      filters,
      { includeMatrix: true },
    );
    const withoutMatrix = await buildCompetitorBoard(
      1,
      "https://own-site.de",
      filters,
      { includeMatrix: false },
    );

    expect(fullExplicit).toEqual(fullDefault);

    // Carried-forward row on 2026-03-04 sets lastMeasuredAt identically.
    expect(fullExplicit.meta.lastMeasuredAt).toBe("2026-03-04");
    expect(withoutMatrix.meta).toEqual(fullExplicit.meta);
    expect(withoutMatrix.ownDomain).toBe(fullExplicit.ownDomain);
    expect(withoutMatrix.series).toEqual(fullExplicit.series);
    expect(withoutMatrix.ranking).toEqual(fullExplicit.ranking);
    expect(withoutMatrix.ownOnDay).toEqual(fullExplicit.ownOnDay);

    // Matrix is populated when included and empty when excluded.
    expect(fullExplicit.matrix.keywords).toHaveLength(3);
    expect(fullExplicit.matrix.domains).toEqual([
      "own-site.de",
      "rival-a.de",
      "rival-b.de",
    ]);
    expect(withoutMatrix.matrix).toEqual({
      domains: [],
      keywords: [],
      cells: [],
      unknown: [],
      checkedDepth: [],
    });

    // Payload with matrix omitted is strictly smaller.
    const fullBytes = Buffer.byteLength(JSON.stringify(fullExplicit), "utf8");
    const slimBytes = Buffer.byteLength(JSON.stringify(withoutMatrix), "utf8");
    expect(slimBytes).toBeLessThan(fullBytes);
  });

  it("reports meta.lastMeasuredAt as null when no current-window rows exist, regardless of includeMatrix", async () => {
    seedBoardFixture();
    state.currentRows = [];
    // Clear comparison rows inside the 31d carry lookback so no row can carry
    // forward into the current window.
    state.comparisonRows = [];
    const filters = {
      startDate: "2026-03-01",
      endDate: "2026-03-05",
      compare: "previous" as const,
    };

    const full = await buildCompetitorBoard(1, "https://own-site.de", filters, {
      includeMatrix: true,
    });
    const slim = await buildCompetitorBoard(1, "https://own-site.de", filters, {
      includeMatrix: false,
    });

    expect(full.meta.lastMeasuredAt).toBeNull();
    expect(slim.meta.lastMeasuredAt).toBeNull();
    expect(slim.meta).toEqual(full.meta);
    expect(slim.ranking).toEqual(full.ranking);
    expect(slim.series).toEqual(full.series);
    expect(slim.ownOnDay).toEqual(full.ownOnDay);
  });

  it("deduplicates overlapping lookback rows and coverage on compare: 'previous'", async () => {
    seedBoardFixture();
    // Move all data into range-filtered store so Query 1 and Query 2 only return
    // rows within their requested bounds. Include a weekly keyword measured on
    // 2026-02-27 (inside comparison window & 31d lookback) that carries forward
    // onto 2026-03-02, plus compare_sites featureItems inside the current window.
    state.allRankings = [
      {
        serpKeywordId: 1,
        date: "2026-02-26",
        items: state.comparisonRows[0]!.items,
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 2,
        date: "2026-02-27",
        items: state.comparisonRows[1]!.items,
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
        serpKeywordId: 3,
        date: "2026-02-26",
        items: state.comparisonRows[2]!.items,
        seResultsCount: 500,
        featureItems: [],
      },
      {
        serpKeywordId: 1,
        date: "2026-03-02",
        items: state.currentRows[0]!.items,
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
        serpKeywordId: 3,
        date: "2026-03-02",
        items: state.currentRows[2]!.items,
        seResultsCount: 500,
        featureItems: [],
      },
    ];
    state.allMeasurements = [
      {
        serpKeywordId: 1,
        date: "2026-03-04",
        status: "failed",
        depthRequested: 100,
        depthFetched: null,
      },
    ];

    const filters = {
      startDate: "2026-03-01",
      endDate: "2026-03-05",
      compare: "previous" as const,
    };

    const board = await buildCompetitorBoard(1, "https://own-site.de", filters);

    // Query 1 (items + featureItems) starts at filters.startDate (no 31d overlap!).
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledTimes(1);
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2026-03-01", "2026-03-05", 1);

    // Query 2 (items only) covers [comparisonLookbackStart, comparisonRange.endDate].
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledTimes(1);
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2026-01-24", "2026-02-28", 1);

    // Single merged coverage query & single depth lookup.
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledWith(
      [1, 2, 3],
      "2026-01-24",
      "2026-03-05",
      1,
    );
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);

    // Weekly keyword 2 carried forward from 2026-02-27 (reused from Query 2)
    // onto 2026-03-02 (all 3 keywords counted) and 2026-03-04 (advancing lastMeasuredAt).
    expect(board.meta.asOf).toBe("2026-03-02");
    expect(board.meta.lastMeasuredAt).toBe("2026-03-04");
    const own = board.ranking.find((r) => r.own)!;
    expect(own.keywordCount).toBe(3);
    expect(own.visibility).not.toBeNull();
    expect(own.visibilityDelta).not.toBeNull();
    // compare_sites counts ONLY current-window featureItems (2026-03-02: 2 rows, 1 hit),
    // never lookback rows (2026-02-27).
    const rivalA = board.ranking.find((r) => r.domain === "rival-a.de")!;
    expect(rivalA.compareSites).toEqual({
      compareSitesDays: 1,
      measuredDays: 2,
    });
  });

  it("keeps 2 bounded coverage queries and 1 depth call on disjoint compare: 'year'", async () => {
    seedBoardFixture();
    state.allRankings = [
      {
        serpKeywordId: 1,
        date: "2025-03-10",
        items: state.comparisonRows[0]!.items,
        seResultsCount: 500,
      },
      {
        serpKeywordId: 1,
        date: "2026-03-10",
        items: state.currentRows[0]!.items,
        seResultsCount: 500,
      },
    ];
    state.allMeasurements = [];

    const filters = {
      startDate: "2026-03-01",
      endDate: "2026-03-28",
      compare: "year" as const,
    };
    await buildCompetitorBoard(1, "https://own-site.de", filters);

    // Disjoint windows: Query 1 keeps full lookbackStart; 2 bounded coverage queries; 1 depth lookup.
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2026-01-29", "2026-03-28", 1);
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2025-01-29", "2025-03-28", 1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(2);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenNthCalledWith(
      1,
      [1, 2, 3],
      "2026-01-29",
      "2026-03-28",
      1,
    );
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenNthCalledWith(
      2,
      [1, 2, 3],
      "2025-01-29",
      "2025-03-28",
      1,
    );
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);
  });

  it("preserves featureItems across [startDate, endDate] on >365d compare: 'year'", async () => {
    seedBoardFixture();
    // Window >365d: 2025-01-01..2026-03-05 -> comparison 2024-01-01..2025-03-05.
    // comparisonRange.endDate (2025-03-05) >= filters.startDate (2025-01-01), so
    // Query 1 must NOT shift past comparisonRange.endDate or featureItems on
    // 2025-02-01 would be lost.
    state.allRankings = [
      {
        serpKeywordId: 1,
        date: "2025-02-01",
        items: state.currentRows[0]!.items,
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
        items: state.currentRows[0]!.items,
        seResultsCount: 500,
        featureItems: [],
      },
    ];
    state.allMeasurements = [];

    const board = await buildCompetitorBoard(1, "https://own-site.de", {
      startDate: "2025-01-01",
      endDate: "2026-03-05",
      compare: "year",
    });

    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2024-12-01", "2026-03-05", 1);
    // Coverage ranges still overlap so measurements merge into 1 call.
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(1);
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);

    const rivalA = board.ranking.find((r) => r.domain === "rival-a.de")!;
    expect(rivalA.compareSites).toEqual({
      compareSitesDays: 1,
      measuredDays: 2,
    });
  });

  it("reuses overlapping lookback slice on 340d compare: 'year' without dropping featureItems", async () => {
    seedBoardFixture();
    // 2025-04-01..2026-03-10 -> lookbackStart = 2025-03-01; comparison = 2024-04-01..2025-03-10.
    // comparisonRange.endDate (2025-03-10) is inside [lookbackStart, filters.startDate).
    state.allRankings = [
      {
        serpKeywordId: 2,
        date: "2025-03-05",
        items: state.comparisonRows[1]!.items,
        seResultsCount: 500,
      },
      {
        serpKeywordId: 1,
        date: "2025-04-02",
        items: state.currentRows[0]!.items,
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
    state.allMeasurements = [];

    const board = await buildCompetitorBoard(1, "https://own-site.de", {
      startDate: "2025-04-01",
      endDate: "2026-03-10",
      compare: "year",
    });

    // Query 1 starts at comparisonRange.endDate + 1 (2025-03-11), still covering
    // all of [2025-04-01, 2026-03-10] with featureItems.
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith([1, 2, 3], "2025-03-11", "2026-03-10", 1);
    expect(serpMeasurementRepo.listByUnitsInRange).toHaveBeenCalledTimes(1);
    expect(depthService.serpDepthOfProject).toHaveBeenCalledTimes(1);

    const rivalA = board.ranking.find((r) => r.domain === "rival-a.de")!;
    expect(rivalA.compareSites).toEqual({
      compareSitesDays: 1,
      measuredDays: 1,
    });
  });
});

describe("getOwnDomainVisibilityDays", () => {
  it("computes exact-domain visibility without loading competitors or top-100 JSONB on normal days", async () => {
    state.tracked = [
      { cuid: "kw_1", keyword: "hochzeit", serpKeywordId: 1, active: true },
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
    ];
    state.volumeRows = [
      {
        normalizedKeyword: "hochzeit",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1000,
      },
    ];
    state.ownPositionRows = [
      {
        serpKeywordId: 1,
        date: "2026-03-02",
        resultCount: 100,
        seResultsCount: 1000,
        own: {
          rank: 3,
          url: "https://www.own-site.de/hochzeit",
          title: "Own",
          duplicateUrls: [],
        },
      },
    ];
    state.allMeasurements = [];

    const result = await getOwnDomainVisibilityDays(1, "https://own-site.de", {
      startDate: "2026-03-01",
      endDate: "2026-03-05",
    });

    expect(result.hasAnyMeasurement).toBe(true);
    expect(result.days.get("2026-03-02")?.rankedCount).toBe(1);
    expect(result.days.get("2026-03-02")?.visibility).toBeGreaterThan(0);
    expect(trackedCompetitorRepo.listByProject).not.toHaveBeenCalled();
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
    expect(serpRankingRepo.listItemsByUnitDates).not.toHaveBeenCalled();
    expect(serpOwnPositionRepo.listRange).toHaveBeenCalledTimes(1);
  });
});
