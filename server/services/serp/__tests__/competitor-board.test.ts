import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCompetitorBoard,
  firstRankByDomain,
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
    async () => state.currentRows,
  ),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(async () => state.comparisonRows),
  listItemsByUnitDates: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(
    async (_ids: number[], _from: string, to: string) =>
      to >= "2026-03-01"
        ? state.currentMeasurements
        : state.comparisonMeasurements,
  ),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: vi.fn(async () => []),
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
  state.tracked = [];
  state.competitors = [];
  state.keywordRows = [];
  state.volumeRows = [];
  state.currentRows = [];
  state.comparisonRows = [];
  state.currentMeasurements = [];
  state.comparisonMeasurements = [];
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
});
