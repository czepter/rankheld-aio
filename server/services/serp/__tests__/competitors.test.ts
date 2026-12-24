// Repointed from server/utils/__tests__/tracked-competitors.test.ts (Task 7
// of the sub-project 4 plan) onto server/services/serp/competitors.ts, the
// relocation target from Task 6. `summarizeCompetitor` and
// `resolveCompetitorRanking` are pure and ported unchanged. `suggestCompetitorDomains`
// now takes `rootUrl` as an explicit argument (the caller resolves the
// project) instead of querying it itself, so its test mocks the
// repositories the service now depends on instead of `#server/db` directly.
//
// SERP UI overhaul: latestSerpItemsByKeyword now also joins search-volume
// data (server/repositories/serp-keyword.repo.ts) so summarizeCompetitor can
// compute a volume-weighted visibilityScore comparable to the project's own
// KPI — mocked here alongside the repos this file already stubbed.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dbResults: {
    existing: [] as { domain: string }[],
    declined: [] as { domain: string }[],
    tracked: [] as {
      cuid: string;
      keyword: string;
      serpKeywordId: number;
      active: boolean;
    }[],
    rankings: [] as {
      serpKeywordId: number;
      items: unknown;
      date: string;
    }[],
    serpKeywords: [] as {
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
    competitorRows: [] as {
      cuid: string;
      domain: string;
      label: string | null;
    }[],
  },
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => mocks.dbResults.competitorRows),
  listDomainsByProject: vi.fn(async () => mocks.dbResults.existing),
  listDeclinedDomainsByProject: vi.fn(async () => mocks.dbResults.declined),
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => mocks.dbResults.tracked),
}));

// The list coverage of each latest row; without a measurement it is complete.
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: vi.fn(async () => new Map()),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listBySerpKeywordIds: vi.fn(async () => mocks.dbResults.rankings),
  // Added when listBySerpKeywordIds gained a date floor: the repository now
  // exports the bound so callers pass it explicitly rather than each computing
  // its own. A fixed value keeps this unit test deterministic — the bound's
  // correctness is covered by the repository's own integration test.
  recentRankingsLowerBound: vi.fn(() => "2020-01-01"),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async (ids: number[]) =>
    mocks.dbResults.serpKeywords.filter((k) => ids.includes(k.id)),
  ),
  findVolumesByNormalizedKeywords: vi.fn(async () => mocks.dbResults.volumes),
}));

const {
  summarizeCompetitor,
  resolveCompetitorRanking,
  resolveCompetitorItems,
  suggestCompetitorDomains,
  listCompetitorsWithSummary,
} = await import("../competitors");
const trackedKeywordRepo =
  await import("#server/repositories/tracked-keyword.repo");

describe("summarizeCompetitor", () => {
  it("averages position only over keywords where the competitor ranked", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 4, volume: null },
      { trackedKeywordCuid: "b", keyword: "b", rank: 10, volume: null },
      { trackedKeywordCuid: "c", keyword: "c", rank: null, volume: null },
    ]);
    expect(result.avgPosition).toBe(7);
    expect(result.coveragePct).toBeCloseTo(66.7, 1);
    expect(result.overlapCount).toBe(2);
  });

  it("returns null avgPosition and 0 coverage when the competitor never ranks", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: null, volume: null },
    ]);
    expect(result.avgPosition).toBeNull();
    expect(result.coveragePct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });

  it("handles an empty keyword set without dividing by zero", () => {
    const result = summarizeCompetitor([]);
    expect(result.avgPosition).toBeNull();
    expect(result.coveragePct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });

  it("volume-weights visibilityScore the same way as the project's own KPI", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 1, volume: 100 },
      { trackedKeywordCuid: "b", keyword: "b", rank: null, volume: 10 },
    ]);
    expect(result.visibilityWeighted).toBe(true);
    // rank1 weight=100, volume-weighted over (100+10) total volume, rank-null weight=0
    expect(result.visibilityScore).toBeCloseTo((100 * 100) / 110, 1);
  });

  it("falls back to unweighted visibility when no keyword has volume data", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 1, volume: null },
    ]);
    expect(result.visibilityWeighted).toBe(false);
    expect(result.visibilityScore).toBe(100);
  });
});

describe("resolveCompetitorRanking", () => {
  it("is synchronous and reuses a pre-built byKeyword map without hitting the db", () => {
    const byKeyword = new Map([
      [
        "kw1",
        {
          keyword: "best tools",
          cuid: "kw1",
          items: [
            {
              rank: 2,
              url: "https://example.com/page",
              domain: "example.com",
              title: "Example",
            },
            {
              rank: 5,
              url: "https://other.com/page",
              domain: "other.com",
              title: "Other",
            },
          ],
          volume: null,
        },
      ],
      [
        "kw2",
        {
          keyword: "top software",
          cuid: "kw2",
          items: [
            {
              rank: 1,
              url: "https://other.com/page",
              domain: "other.com",
              title: "Other",
            },
          ],
          volume: null,
        },
      ],
    ]);

    // No `await` here: the whole point is that resolveCompetitorRanking no
    // longer performs its own db fetch, so it can run synchronously over a
    // map computed once per request (see index.get.ts).
    const result = resolveCompetitorRanking(byKeyword, "example.com");

    expect(result).toEqual([
      {
        trackedKeywordCuid: "kw1",
        keyword: "best tools",
        rank: 2,
        volume: null,
      },
      {
        trackedKeywordCuid: "kw2",
        keyword: "top software",
        rank: null,
        volume: null,
      },
    ]);
  });

  it("reuses the same map across multiple competitors without recomputation", () => {
    const byKeyword = new Map([
      [
        "kw1",
        {
          keyword: "best tools",
          cuid: "kw1",
          items: [
            { rank: 1, url: "https://a.com/page", domain: "a.com", title: "A" },
            { rank: 2, url: "https://b.com/page", domain: "b.com", title: "B" },
          ],
          volume: 50,
        },
      ],
    ]);

    const resultA = resolveCompetitorRanking(byKeyword, "a.com");
    const resultB = resolveCompetitorRanking(byKeyword, "b.com");

    expect(resultA).toEqual([
      { trackedKeywordCuid: "kw1", keyword: "best tools", rank: 1, volume: 50 },
    ]);
    expect(resultB).toEqual([
      { trackedKeywordCuid: "kw1", keyword: "best tools", rank: 2, volume: 50 },
    ]);
  });
});

// Shared by both describes below: resolveCompetitorItems's own tests and the
// regression check that resolveCompetitorRanking, reimplemented on top of
// it, still returns exactly its original four fields over the same map.
const itemsWrapperFixture = new Map([
  [
    "kw-a",
    {
      keyword: "fotograf jena",
      cuid: "kw-a",
      items: [
        {
          rank: 5,
          url: "https://allefotografen.de/jena",
          domain: "allefotografen.de",
          title: "Fotografen in Jena",
        },
      ],
      volume: 2400,
    },
  ],
  [
    "kw-b",
    {
      keyword: "babyfotos jena",
      cuid: "kw-b",
      items: [],
      volume: 320,
    },
  ],
]);

describe("resolveCompetitorItems", () => {
  const byKeyword = itemsWrapperFixture;

  it("keeps url and title alongside the rank", () => {
    const items = resolveCompetitorItems(byKeyword, "allefotografen.de");
    const hit = items.find((i) => i.trackedKeywordCuid === "kw-a");
    expect(hit).toMatchObject({
      rank: 5,
      url: "https://allefotografen.de/jena",
      title: "Fotografen in Jena",
      volume: 2400,
    });
  });

  it("reports null url and title when the domain does not rank there", () => {
    const items = resolveCompetitorItems(byKeyword, "allefotografen.de");
    const miss = items.find((i) => i.trackedKeywordCuid === "kw-b");
    expect(miss).toMatchObject({ rank: null, url: null, title: null });
  });

  it("stays the same length as the keyword map regardless of matches", () => {
    expect(resolveCompetitorItems(byKeyword, "nobody.example")).toHaveLength(2);
  });
});

describe("resolveCompetitorRanking as a resolveCompetitorItems wrapper", () => {
  it("still returns exactly rank, keyword, cuid and volume", () => {
    const rankings = resolveCompetitorRanking(
      itemsWrapperFixture,
      "allefotografen.de",
    );
    expect(rankings).toEqual([
      {
        trackedKeywordCuid: "kw-a",
        keyword: "fotograf jena",
        rank: 5,
        volume: 2400,
      },
      {
        trackedKeywordCuid: "kw-b",
        keyword: "babyfotos jena",
        rank: null,
        volume: 320,
      },
    ]);
  });
});

describe("suggestCompetitorDomains", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbResults = {
      existing: [],
      declined: [],
      tracked: [],
      rankings: [],
      serpKeywords: [],
      volumes: [],
    };
  });

  it("excludes existing tracked competitors even when stored with different normalization", async () => {
    const projectId = 1;

    // Existing competitor stored as "WWW.Example.com" (mixed case + www prefix)
    mocks.dbResults.existing = [{ domain: "WWW.Example.com" }];

    // Three tracked keywords
    mocks.dbResults.tracked = [
      {
        cuid: "kw1",
        keyword: "best tools",
        serpKeywordId: 101,
        active: true,
      },
      {
        cuid: "kw2",
        keyword: "top software",
        serpKeywordId: 102,
        active: true,
      },
      {
        cuid: "kw3",
        keyword: "software comparison",
        serpKeywordId: 103,
        active: true,
      },
    ];

    // SERP rankings: each keyword has both example.com and other.com
    // This means example.com should appear 3 times, other.com should appear 3 times
    mocks.dbResults.rankings = [
      {
        serpKeywordId: 101,
        items: [
          {
            rank: 1,
            url: "https://example.com/page1",
            domain: "example.com",
            title: "Example",
          },
          {
            rank: 2,
            url: "https://other.com/page",
            domain: "other.com",
            title: "Other",
          },
        ],
        date: "2026-07-19",
      },
      {
        serpKeywordId: 102,
        items: [
          {
            rank: 1,
            url: "https://example.com/page2",
            domain: "example.com",
            title: "Example",
          },
          {
            rank: 3,
            url: "https://other.com/page",
            domain: "other.com",
            title: "Other",
          },
        ],
        date: "2026-07-19",
      },
      {
        serpKeywordId: 103,
        items: [
          {
            rank: 2,
            url: "https://example.com/page3",
            domain: "example.com",
            title: "Example",
          },
          {
            rank: 4,
            url: "https://other.com/page",
            domain: "other.com",
            title: "Other",
          },
        ],
        date: "2026-07-19",
      },
    ];

    const suggestions = await suggestCompetitorDomains(
      projectId,
      "https://mysite.com",
    );

    // "example.com" should NOT be suggested because it's already tracked
    // (even though it was stored as "WWW.Example.com")
    const exampleDomainSuggestion = suggestions.find(
      (s) => s.domain === "example.com",
    );
    expect(exampleDomainSuggestion).toBeUndefined();

    // "other.com" should be suggested (3 occurrences across 3 keywords, >= 3 threshold)
    const otherDomainSuggestion = suggestions.find(
      (s) => s.domain === "other.com",
    );
    expect(otherDomainSuggestion).toBeDefined();
    expect(otherDomainSuggestion?.occurrenceCount).toBe(3);
    // other.com ranks 2, 3, 4 across the three keywords -> avg 3.
    expect(otherDomainSuggestion?.avgPosition).toBe(3);
  });
});

describe("suggestCompetitorDomains enrichment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbResults = {
      existing: [],
      declined: [],
      // Eight tracked keywords: bridebook.com appears in all eight (broad
      // coverage) at positions in the twenties (shallow), fotograf-jena.com
      // appears in exactly three (still >= the 3-occurrence suggestion
      // threshold) at positions under 10 (focused, not shallow), and
      // hochzeitsportal24.de appears in exactly three of the eight (below
      // the 0.6 breadth threshold) at positions in the teens (also shallow)
      // — the last domain isolates the breadth axis: it is deep-ranking like
      // a directory but not broadly present, so it must stay "site" even
      // though it clears the depth condition alone.
      tracked: [
        {
          cuid: "kw1",
          keyword: "hochzeitsfotograf jena",
          serpKeywordId: 201,
          active: true,
        },
        {
          cuid: "kw2",
          keyword: "hochzeitsfotograf thüringen",
          serpKeywordId: 202,
          active: true,
        },
        {
          cuid: "kw3",
          keyword: "fotograf jena hochzeit",
          serpKeywordId: 203,
          active: true,
        },
        {
          cuid: "kw4",
          keyword: "hochzeitsfotos jena",
          serpKeywordId: 204,
          active: true,
        },
        {
          cuid: "kw5",
          keyword: "hochzeitsfotograf preise",
          serpKeywordId: 205,
          active: true,
        },
        {
          cuid: "kw6",
          keyword: "hochzeitslocation jena",
          serpKeywordId: 206,
          active: true,
        },
        {
          cuid: "kw7",
          keyword: "hochzeitsplaner jena",
          serpKeywordId: 207,
          active: true,
        },
        {
          cuid: "kw8",
          keyword: "hochzeitsanbieter thüringen",
          serpKeywordId: 208,
          active: true,
        },
      ],
      rankings: [
        {
          serpKeywordId: 201,
          items: [
            {
              rank: 21,
              url: "https://bridebook.com/vendor1",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 5,
              url: "https://fotograf-jena.com/",
              domain: "fotograf-jena.com",
              title: "Fotograf Jena",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 202,
          items: [
            {
              rank: 23,
              url: "https://bridebook.com/vendor2",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 8,
              url: "https://fotograf-jena.com/",
              domain: "fotograf-jena.com",
              title: "Fotograf Jena",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 203,
          items: [
            {
              rank: 25,
              url: "https://bridebook.com/vendor3",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 3,
              url: "https://fotograf-jena.com/",
              domain: "fotograf-jena.com",
              title: "Fotograf Jena",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 204,
          items: [
            {
              rank: 27,
              url: "https://bridebook.com/vendor4",
              domain: "bridebook.com",
              title: "Bridebook",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 205,
          items: [
            {
              rank: 29,
              url: "https://bridebook.com/vendor5",
              domain: "bridebook.com",
              title: "Bridebook",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 206,
          items: [
            {
              rank: 22,
              url: "https://bridebook.com/vendor6",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 15,
              url: "https://hochzeitsportal24.de/anbieter1",
              domain: "hochzeitsportal24.de",
              title: "Hochzeitsportal24",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 207,
          items: [
            {
              rank: 24,
              url: "https://bridebook.com/vendor7",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 17,
              url: "https://hochzeitsportal24.de/anbieter2",
              domain: "hochzeitsportal24.de",
              title: "Hochzeitsportal24",
            },
          ],
          date: "2026-08-01",
        },
        {
          serpKeywordId: 208,
          items: [
            {
              rank: 26,
              url: "https://bridebook.com/vendor8",
              domain: "bridebook.com",
              title: "Bridebook",
            },
            {
              rank: 19,
              url: "https://hochzeitsportal24.de/anbieter3",
              domain: "hochzeitsportal24.de",
              title: "Hochzeitsportal24",
            },
          ],
          date: "2026-08-01",
        },
      ],
      serpKeywords: [],
      volumes: [],
    };
  });

  it("reports how many keywords the suggestion was measured against", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    expect(suggestions[0]?.totalKeywordCount).toBeGreaterThan(0);
    expect(suggestions[0]?.occurrenceCount).toBeLessThanOrEqual(
      suggestions[0]?.totalKeywordCount ?? 0,
    );
  });

  it("marks a broadly present, mid-ranking domain as a directory", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    const directory = suggestions.find((s) => s.domain === "bridebook.com");
    expect(directory?.kind).toBe("directory");
  });

  it("leaves a focused competitor marked as an ordinary site", async () => {
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    const site = suggestions.find((s) => s.domain === "fotograf-jena.com");
    expect(site?.kind).toBe("site");
  });

  it("keeps a deep-ranking but narrowly-present domain a site, not a directory", async () => {
    // hochzeitsportal24.de clears the depth condition alone (avg position in
    // the teens, > the 10 shallow threshold) exactly like bridebook.com
    // does, but it only appears in 3 of the 8 tracked keywords (0.375
    // coverage, below the 0.6 breadth threshold) instead of all 8. If the
    // `broad &&` clause were ever dropped from the classification, this
    // domain would flip to "directory" — proving breadth is independently
    // load-bearing, not merely implied by the depth check.
    const suggestions = await suggestCompetitorDomains(
      1,
      "https://meine-domain.de",
    );
    const narrow = suggestions.find((s) => s.domain === "hochzeitsportal24.de");
    expect(narrow?.occurrenceCount).toBe(3);
    expect(narrow?.totalKeywordCount).toBe(8);
    expect(
      (narrow?.occurrenceCount ?? 0) / (narrow?.totalKeywordCount ?? 1),
    ).toBeLessThan(0.6);
    expect(narrow?.avgPosition).toBeGreaterThan(10);
    expect(narrow?.kind).toBe("site");
  });
});

describe("listCompetitorsWithSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbResults = {
      existing: [],
      declined: [],
      tracked: [],
      rankings: [],
      serpKeywords: [],
      volumes: [],
      competitorRows: [],
    };
  });

  it("skips the SERP fan-out entirely when the project tracks no competitors", async () => {
    const result = await listCompetitorsWithSummary(1);

    expect(result).toEqual([]);
    // latestSerpItemsByKeyword's first call is tracked-keyword.repo's
    // listByProject — asserting it was never reached pins that the 90-day
    // fan-out (every active tracked keyword's full items JSON) is skipped,
    // not just that the final result happens to be empty.
    expect(trackedKeywordRepo.listByProject).not.toHaveBeenCalled();
  });
});
