import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitors: [] as { cuid: string; domain: string; label: string | null }[],
  rows: [] as {
    serpKeywordId: number;
    date: string;
    items: unknown;
    featureItems?: unknown;
  }[],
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

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => mocks.tracked),
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => mocks.competitors),
}));

vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => mocks.keywords),
  findVolumesByNormalizedKeywords: vi.fn(async () => mocks.volumes),
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: vi.fn(
    async () => mocks.rows,
  ),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], startDate: string) =>
      startDate === "2026-05-01" ? mocks.rows : mocks.comparisonRows,
  ),
}));

const { buildCompetitorBoard } = await import("../competitor-board");
const serpRankingRepo = await import("#server/repositories/serp-ranking.repo");

const FILTERS = {
  startDate: "2026-05-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

function item(rank: number, domain: string) {
  return { rank, url: `https://${domain}/x`, domain, title: domain };
}

function block(domain: string | null, rank: number | null) {
  return { type: "compare_sites", rank, domain, url: null, title: null };
}

/**
 * block-only.de is only in the block, organic-only.de only organic,
 * both.de both. Two keywords over three days, one `null` entry per block,
 * the own domain in the block once.
 */
function useBlockFixture() {
  mocks.competitors = [
    { cuid: "c-block", domain: "block-only.de", label: null },
    { cuid: "c-organic", domain: "organic-only.de", label: null },
    { cuid: "c-both", domain: "both.de", label: null },
  ];
  const organic = [
    item(3, "meine-domain.de"),
    item(1, "organic-only.de"),
    item(6, "both.de"),
  ];
  const row = (serpKeywordId: number, date: string, domains: string[]) => ({
    serpKeywordId,
    date,
    items: organic,
    featureItems: [
      block(null, 1),
      ...domains.map((domain, index) => block(domain, index + 2)),
    ],
  });
  mocks.rows = [
    row(1, "2026-07-30", ["block-only.de", "www.meine-domain.de"]),
    row(1, "2026-07-31", ["shop.block-only.de", "both.de"]),
    row(1, "2026-08-01", ["Block-Only.de", "block-only.de"]),
    row(2, "2026-07-30", ["block-only.de"]),
    row(2, "2026-07-31", []),
    row(2, "2026-08-01", ["both.de"]),
  ];
  mocks.comparisonRows = [row(1, "2026-04-01", ["organic-only.de"])];
}

const withoutBlockItems = () =>
  mocks.rows.map(({ featureItems: _featureItems, ...rest }) => rest);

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
    vi.clearAllMocks();
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    expect(board.series).toEqual([]);
    expect(board.matrix.keywords).toEqual([]);
    expect(board.meta.lastMeasuredAt).toBeNull();
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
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

  it("rates a day by the keywords measured on it, not by all tracked ones", async () => {
    mocks.competitors = [];
    mocks.rows = [
      {
        serpKeywordId: 1,
        date: "2026-07-31",
        items: [item(1, "meine-domain.de")],
      },
    ];

    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    // The second keyword has no result yet; it must not halve the day.
    expect(board.series[0]?.points[0]).toMatchObject({ coverage: 100 });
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

describe("buildCompetitorBoard similar-sites block", () => {
  const build = () =>
    buildCompetitorBoard(1, "https://www.meine-domain.de/", FILTERS);

  const presence = async () =>
    Object.fromEntries(
      (await build()).ranking.map((row) => [row.domain, row.compareSites]),
    );

  beforeEach(useBlockFixture);

  it("counts every measurement of the period per participant, own row included", async () => {
    // Six rows over two keywords: more than the latest row per keyword.
    expect(await presence()).toEqual({
      "meine-domain.de": { compareSitesDays: 1, measuredDays: 6 },
      "block-only.de": { compareSitesDays: 4, measuredDays: 6 },
      "organic-only.de": { compareSitesDays: 0, measuredDays: 6 },
      "both.de": { compareSitesDays: 2, measuredDays: 6 },
    });
  });

  it("shows a block-only competitor with no organic coverage", async () => {
    const row = (await build()).ranking.find(
      (entry) => entry.domain === "block-only.de",
    );
    expect(row?.coveragePct).toBe(0);
    expect(row?.compareSites.compareSitesDays).toBe(4);
  });

  it("reports zero over zero when the period holds no measurement", async () => {
    mocks.rows = [];
    for (const value of Object.values(await presence())) {
      expect(value).toEqual({ compareSitesDays: 0, measuredDays: 0 });
    }
  });

  it("reads block entries for the current period of active keywords only", async () => {
    mocks.tracked = [
      ...mocks.tracked,
      { cuid: "kw-off", keyword: "inaktiv", serpKeywordId: 3, active: false },
    ];
    vi.clearAllMocks();
    await build();

    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledTimes(1);
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).toHaveBeenCalledWith(
      [1, 2],
      // 31 days before the period: a monthly result can still count in it.
      "2026-03-31",
      FILTERS.endDate,
      1,
    );
  });

  it("leaves every organic value unchanged", async () => {
    const withBlocks = await build();
    mocks.rows = withoutBlockItems();
    const withoutBlocks = await build();

    const organic = (board: typeof withBlocks) => ({
      ...board,
      ranking: board.ranking.map(
        ({ compareSites: _compareSites, ...rest }) => rest,
      ),
    });
    expect(organic(withBlocks)).toEqual(organic(withoutBlocks));
    // Guards the comparison above against a fixture without block hits.
    expect(withBlocks.ranking).not.toEqual(withoutBlocks.ranking);
  });
});
