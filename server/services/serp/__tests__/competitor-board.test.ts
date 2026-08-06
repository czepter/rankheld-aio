import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitors: [] as { cuid: string; domain: string; label: string | null }[],
  rows: [] as { serpKeywordId: number; date: string; items: unknown }[],
  comparisonRows: [] as {
    serpKeywordId: number;
    date: string;
    items: unknown;
  }[],
  keywords: [] as {
    id: number;
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
  }[],
  volumes: [] as {
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    searchVolume: number | null;
  }[],
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => mocks.tracked),
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => mocks.competitors),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => mocks.keywords),
  findVolumesByNormalizedKeywords: vi.fn(async () => mocks.volumes),
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], startDate: string) =>
      startDate === "2026-05-01" ? mocks.rows : mocks.comparisonRows,
  ),
}));

const { buildCompetitorBoard } = await import("../competitor-board");

const FILTERS = {
  startDate: "2026-05-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

function item(rank: number, domain: string) {
  return { rank, url: `https://${domain}/x`, domain, title: domain };
}

beforeEach(() => {
  mocks.tracked = [
    { cuid: "kw-a", keyword: "fotograf jena", serpKeywordId: 1, active: true },
    { cuid: "kw-b", keyword: "babyfotos jena", serpKeywordId: 2, active: true },
  ];
  mocks.competitors = [
    { cuid: "c-1", domain: "allefotografen.de", label: null },
    { cuid: "c-2", domain: "fotojana.de", label: "Jana" },
  ];
  mocks.keywords = [
    {
      id: 1,
      normalizedKeyword: "fotograf jena",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 2,
      normalizedKeyword: "babyfotos jena",
      locationCode: 2276,
      languageCode: "de",
    },
  ];
  mocks.volumes = [
    {
      normalizedKeyword: "fotograf jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 2400,
    },
    {
      normalizedKeyword: "babyfotos jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 2000,
    },
  ];
  mocks.rows = [
    {
      serpKeywordId: 1,
      date: "2026-08-01",
      items: [
        item(2, "meine-domain.de"),
        item(5, "allefotografen.de"),
        item(18, "fotojana.de"),
      ],
    },
    {
      serpKeywordId: 2,
      date: "2026-08-01",
      items: [item(1, "allefotografen.de"), item(7, "fotojana.de")],
    },
  ];
  mocks.comparisonRows = [
    {
      serpKeywordId: 1,
      date: "2026-04-01",
      items: [item(9, "meine-domain.de"), item(3, "allefotografen.de")],
    },
  ];
});

describe("buildCompetitorBoard", () => {
  it("puts the project's own domain into the ranking as a participant", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://www.meine-domain.de/",
      FILTERS,
    );

    expect(board.ownDomain).toBe("meine-domain.de");
    expect(board.ranking.map((r) => r.domain)).toContain("meine-domain.de");
    expect(board.ranking.find((r) => r.own)?.id).toBeNull();
  });

  it("ranks participants by visibility, own domain included", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    const ranks = Object.fromEntries(
      board.ranking.map((r) => [r.domain, r.rank]),
    );
    expect(ranks["allefotografen.de"]).toBe(1);
    expect(ranks["meine-domain.de"]).toBe(2);
    expect(board.ranking.every((r, index) => r.rank === index + 1)).toBe(true);
  });

  it("leaves overlapCount null for the own row, where it would be meaningless", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.ranking.find((r) => r.own)?.overlapCount).toBeNull();
    expect(
      board.ranking.find((r) => r.domain === "allefotografen.de")?.overlapCount,
    ).toBe(2);
  });

  it("computes the visibility delta against the comparison window", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    const own = board.ranking.find((r) => r.own);
    // own moved from position 9 to position 2 on the only comparable keyword
    expect(own?.visibilityDelta).not.toBeNull();
    expect(own?.visibilityDelta ?? 0).toBeGreaterThan(0);
  });

  it("emits raw positions in the matrix, own domain first, null when absent", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.matrix.domains[0]).toBe("meine-domain.de");
    const babyIndex = board.matrix.keywords.findIndex((k) => k.cuid === "kw-b");
    expect(board.matrix.cells[babyIndex]?.[0]).toBeNull();
    expect(board.matrix.cells[babyIndex]?.[1]).toBe(1);
  });

  it("orders matrix keywords by volume-weighted gap, biggest first", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.matrix.keywords[0]?.cuid).toBe("kw-b");
    expect(board.matrix.keywords[0]?.gapScore).toBeGreaterThan(
      board.matrix.keywords[1]?.gapScore ?? 0,
    );
  });

  it("reports the last measured day", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );
    expect(board.meta.lastMeasuredAt).toBe("2026-08-01");
    expect(board.meta.competitorCount).toBe(2);
    expect(board.meta.keywordCount).toBe(2);
  });

  it("returns an empty board without querying rankings when no keyword is tracked", async () => {
    mocks.tracked = [];
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.series).toEqual([]);
    expect(board.matrix.keywords).toEqual([]);
    expect(board.meta.lastMeasuredAt).toBeNull();
  });

  it("still returns the own participant when no competitor is tracked", async () => {
    mocks.competitors = [];
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.ranking).toHaveLength(1);
    expect(board.ranking[0]?.own).toBe(true);
    expect(board.matrix.domains).toEqual(["meine-domain.de"]);
  });

  it("emits one series per participant with a point per measured day", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.series).toHaveLength(3);
    expect(board.series.find((s) => s.own)?.domain).toBe("meine-domain.de");
    expect(board.series[0]?.points.map((p) => p.date)).toEqual(["2026-08-01"]);
  });
});
