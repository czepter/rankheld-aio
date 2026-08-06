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
