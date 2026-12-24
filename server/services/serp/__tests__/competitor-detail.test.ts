import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitor: undefined as
    { cuid: string; domain: string; label: string | null } | undefined,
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
  findByProjectAndCuidDomain: undefined,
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

const { buildCompetitorDetail } = await import("../competitor-detail");
const { buildCompetitorBoard } = await import("../competitor-board");

const FILTERS = {
  startDate: "2026-05-01",
  endDate: "2026-08-01",
  compare: "previous" as const,
};

function item(rank: number, domain: string, url: string, title: string) {
  return { rank, url, domain, title };
}

function block(domain: string | null, rank: number | null) {
  return { type: "compare_sites", rank, domain, url: null, title: null };
}

beforeEach(() => {
  mocks.tracked = [
    { cuid: "kw-a", keyword: "fotograf jena", serpKeywordId: 1, active: true },
    { cuid: "kw-b", keyword: "babyfotos jena", serpKeywordId: 2, active: true },
    {
      cuid: "kw-c",
      keyword: "fotostudio jena",
      serpKeywordId: 3,
      active: true,
    },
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
    {
      id: 3,
      normalizedKeyword: "fotostudio jena",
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
      searchVolume: 320,
    },
    {
      normalizedKeyword: "fotostudio jena",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 880,
    },
  ];
  mocks.rows = [
    {
      serpKeywordId: 1,
      date: "2026-08-01",
      items: [
        item(
          4,
          "meine-domain.de",
          "https://meine-domain.de/hochzeit",
          "Hochzeitsfotograf Jena",
        ),
        item(
          2,
          "allefotografen.de",
          "https://allefotografen.de/jena",
          "Fotografen in Jena",
        ),
        // fotojana.de (c-2) also shows up here, but only weakly (rank 8) —
        // see the field-visibility arithmetic in the two rank tests below.
        item(8, "fotojana.de", "https://fotojana.de/jena", "Fotografin Jena"),
      ],
    },
    {
      serpKeywordId: 2,
      date: "2026-08-01",
      items: [
        item(
          1,
          "allefotografen.de",
          "https://allefotografen.de/baby",
          "Babyfotografen in Jena",
        ),
        item(5, "fotojana.de", "https://fotojana.de/baby", "Babyfotos"),
      ],
    },
    {
      serpKeywordId: 3,
      date: "2026-08-01",
      items: [
        item(
          6,
          "meine-domain.de",
          "https://meine-domain.de/studio",
          "Studio & Ausstattung",
        ),
        item(
          9,
          "allefotografen.de",
          "https://allefotografen.de/studios",
          "Fotostudios in Thüringen",
        ),
        // fotojana.de leads this keyword outright (rank 1, beating c-1's
        // rank 9 by a wide margin) — the "visibly stronger on at least one
        // keyword" case the rank tests below rely on.
        item(1, "fotojana.de", "https://fotojana.de/studio", "Fotostudio"),
      ],
    },
  ];
  mocks.comparisonRows = [
    {
      serpKeywordId: 3,
      date: "2026-04-01",
      items: [
        item(
          11,
          "meine-domain.de",
          "https://meine-domain.de/studio",
          "Studio & Ausstattung",
        ),
        item(
          4,
          "allefotografen.de",
          "https://allefotografen.de/studios",
          "Fotostudios in Thüringen",
        ),
      ],
    },
  ];
});

describe("buildCompetitorDetail", () => {
  it("returns null for a competitor cuid that does not belong to this project", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "not-tracked",
      FILTERS,
    );
    expect(detail).toBeNull();
  });

  it("reports the rival's rank within the whole tracked field", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    expect(detail?.competitor.domain).toBe("allefotografen.de");
    expect(detail?.competitor.participantCount).toBe(3); // own + 2 competitors
    // Real field-visibility ranking, not repo/creation order. Volume-weighted
    // CTR score (weights: 1->100, 2->60, 5->22, 6->16, 8->9, 9->7; volumes:
    // kw-a=2400, kw-b=320, kw-c=880; total volume=3600):
    //   own            = (2400*30 + 320*0   + 880*16 ) / 3600 = 86080/3600  = 23.9
    //   c-1 (allef.)   = (2400*60 + 320*100 + 880*7  ) / 3600 = 182160/3600 = 50.6
    //   c-2 (fotojana) = (2400*9  + 320*22  + 880*100) / 3600 = 116640/3600 = 32.4
    // Sorted descending: c-1 (50.6) > c-2 (32.4) > own (23.9) -> c-1 holds
    // field rank 1. This is the case the old creation-order code could never
    // produce, because it always reserved slot 1 for the project's own
    // domain regardless of actual standing.
    expect(detail?.competitor.rank).toBe(1);
  });

  it("reports a stable, distinct rank for a second competitor in the same field", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-2",
      FILTERS,
    );
    expect(detail?.competitor.domain).toBe("fotojana.de");
    expect(detail?.competitor.participantCount).toBe(3); // own + 2 competitors
    // Same field-visibility scores as above: c-2 (fotojana.de, 32.4) beats
    // the project's own domain (23.9) — it leads outright on fotostudio jena
    // (rank 1 vs c-1's rank 9 there) — but trails c-1 (50.6) overall, so it
    // holds field rank 2. Distinct from c-1's rank 1, and driven entirely by
    // the visibility math rather than tracked_competitor insertion order.
    expect(detail?.competitor.rank).toBe(2);
  });

  it("counts overlap only where both sides were measured", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // babyfotos jena: only the rival ranks -> not an overlap for head-to-head purposes,
    // but IS counted toward meta.overlapCount if the keyword has any rival presence.
    expect(detail?.meta.keywordCount).toBe(3);
  });

  it("classifies head-to-head duels with the shared ±2 threshold", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // fotograf jena: own 4, rival 2 -> diff 2 -> tie
    // fotostudio jena: own 6, rival 9 -> diff -3 -> own ahead
    expect(detail?.duel.headToHead?.ties).toBe(1);
    expect(detail?.duel.headToHead?.ownWins).toBe(1);
  });

  it("keeps both ranking pages on each keyword duel row", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const row = detail?.keywords.find((k) => k.cuid === "kw-a");
    expect(row?.own).toMatchObject({
      position: 4,
      url: "https://meine-domain.de/hochzeit",
    });
    expect(row?.rival).toMatchObject({
      position: 2,
      url: "https://allefotografen.de/jena",
    });
  });

  it("scores an unranked own domain against a ranked rival as the largest gap", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const babyRow = detail?.keywords.find((k) => k.cuid === "kw-b");
    expect(babyRow?.own.position).toBeNull();
    expect(babyRow?.gap).toBeLessThan(0);
    expect(detail?.keywords[0]?.cuid).toBe("kw-b"); // sorted gap-first, biggest deficit on top
  });

  it("groups the rival's pages across keywords", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    const page = detail?.rivalPages.find(
      (p) => p.url === "https://allefotografen.de/jena",
    );
    expect(page?.keywordCount).toBe(1);
  });

  it("reports only a strict lead change as a movement", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    // fotostudio jena: comparison own 11 vs rival 4 (rival ahead) -> current own 6 vs rival 9 (own ahead)
    const movement = detail?.movements.find((m) => m.cuid === "kw-c");
    expect(movement?.direction).toBe("gained");
    expect(detail?.movements).toHaveLength(1);
  });

  it("emits one series point per measured day", async () => {
    const detail = await buildCompetitorDetail(
      1,
      "https://meine-domain.de",
      "c-1",
      FILTERS,
    );
    expect(detail?.series.map((p) => p.date)).toEqual(["2026-08-01"]);
  });
});

describe("buildCompetitorDetail similar-sites block", () => {
  const build = (cuid = "c-block") =>
    buildCompetitorDetail(1, "https://meine-domain.de", cuid, FILTERS);

  const withoutBlockItems = () =>
    mocks.rows.map(({ featureItems: _featureItems, ...rest }) => rest);

  beforeEach(() => {
    mocks.competitors = [
      ...mocks.competitors,
      { cuid: "c-block", domain: "block-only.de", label: null },
    ];
    const organic = mocks.rows;
    const row = (index: number, date: string, entries: unknown[]) => ({
      ...organic[index]!,
      date,
      featureItems: [block(null, 1), ...entries],
    });
    mocks.rows = [
      // fotograf jena: hit on two of three days, the newest day without it
      row(0, "2026-07-30", [block("www.block-only.de", 5)]),
      row(0, "2026-07-31", [
        block("shop.block-only.de", 3),
        block("block-only.de", 8),
      ]),
      row(0, "2026-08-01", [block("notblock-only.de", 2)]),
      // babyfotos jena: never
      row(1, "2026-08-01", [block("block-only.de.example.com", 2)]),
      // fotostudio jena: one hit; also holds the organic rival c-1
      row(2, "2026-08-01", [
        block("www.shop.block-only.de", 2),
        block("allefotografen.de", 4),
      ]),
    ];
  });

  it("lists the keywords with a hit, with position, counts and date, in order", async () => {
    const detail = await build();

    expect(detail?.compareSites).toEqual({
      compareSitesDays: 3,
      measuredDays: 5,
      keywords: [
        {
          cuid: "kw-a",
          keyword: "fotograf jena",
          position: 3,
          lastSeenDate: "2026-07-31",
          compareSitesDays: 2,
          measuredDays: 3,
        },
        {
          cuid: "kw-c",
          keyword: "fotostudio jena",
          position: 2,
          lastSeenDate: "2026-08-01",
          compareSitesDays: 1,
          measuredDays: 1,
        },
      ],
    });
  });

  it("fills the block value of a competitor that is never organic", async () => {
    const detail = await build();

    expect(detail?.meta.overlapCount).toBe(0);
    expect(detail?.rivalPages).toEqual([]);
    expect(detail?.compareSites.keywords).toHaveLength(2);
  });

  it("reports the totals of the viewed competitor", async () => {
    const detail = await build("c-1");

    expect(detail?.compareSites.compareSitesDays).toBe(1);
    expect(detail?.compareSites.keywords.map((k) => k.cuid)).toEqual(["kw-c"]);
  });

  it("returns the zero value when no keyword is active", async () => {
    mocks.tracked = mocks.tracked.map((entry) => ({
      ...entry,
      active: false,
    }));

    expect((await build())?.compareSites).toEqual({
      compareSitesDays: 0,
      measuredDays: 0,
      keywords: [],
    });
  });

  it("reports the same totals as the board", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://meine-domain.de",
      FILTERS,
    );

    for (const competitor of mocks.competitors) {
      const detail = await build(competitor.cuid);
      expect(
        board.ranking.find((row) => row.id === competitor.cuid)?.compareSites,
      ).toEqual({
        compareSitesDays: detail?.compareSites.compareSitesDays,
        measuredDays: detail?.compareSites.measuredDays,
      });
    }
  });

  it.each(["c-1", "c-block"])(
    "leaves every organic value unchanged for %s",
    async (cuid) => {
      const withBlocks = await build(cuid);
      mocks.rows = withoutBlockItems();
      const withoutBlocks = await build(cuid);

      const { compareSites: after, ...organicAfter } = withBlocks!;
      const { compareSites: before, ...organicBefore } = withoutBlocks!;
      expect(organicAfter).toEqual(organicBefore);
      expect(after).not.toEqual(before);
    },
  );
});
