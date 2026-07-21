import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveCompetitorRanking, summarizeCompetitor, suggestCompetitorDomains } from "../tracked-competitors";

const mocks = vi.hoisted(() => ({
  dbResults: {
    project: null as { rootUrl: string } | null,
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
  },
}));

vi.mock("#server/db", async () => {
  // Import actual schema objects
  const {
    projects,
    serpRankings,
    trackedCompetitorDeclines,
    trackedCompetitors,
    trackedKeywords,
  } = await import("#server/db/schema.postgres");

  const makeChain = () => {
    let fromTableRef: unknown = null;

    return {
      select: vi.fn(function () {
        return this;
      }),
      from: vi.fn(function (table: unknown) {
        fromTableRef = table;
        return this;
      }),
      where: vi.fn(function () {
        return this;
      }),
      limit: vi.fn(async function () {
        if (fromTableRef === projects) {
          return mocks.dbResults.project
            ? [mocks.dbResults.project]
            : [];
        }
        return [];
      }),
      orderBy: vi.fn(function () {
        return this;
      }),
      then: async function (
        onFulfilled?: (value: unknown) => unknown,
      ) {
        let result: unknown = [];

        if (fromTableRef === projects) {
          result = mocks.dbResults.project
            ? [mocks.dbResults.project]
            : [];
        } else if (fromTableRef === trackedCompetitors) {
          result = mocks.dbResults.existing;
        } else if (fromTableRef === trackedCompetitorDeclines) {
          result = mocks.dbResults.declined;
        } else if (fromTableRef === trackedKeywords) {
          result = mocks.dbResults.tracked;
        } else if (fromTableRef === serpRankings) {
          result = mocks.dbResults.rankings;
        }

        return onFulfilled ? onFulfilled(result) : result;
      },
    };
  };

  return {
    db: {
      select: vi.fn(() => makeChain()),
    },
  };
});

describe("summarizeCompetitor", () => {
  it("averages position only over keywords where the competitor ranked", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 4 },
      { trackedKeywordCuid: "b", keyword: "b", rank: 10 },
      { trackedKeywordCuid: "c", keyword: "c", rank: null },
    ]);
    expect(result.avgPosition).toBe(7);
    expect(result.visibilityPct).toBeCloseTo(66.7, 1);
    expect(result.overlapCount).toBe(2);
  });

  it("returns null avgPosition and 0 visibility when the competitor never ranks", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: null },
    ]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });

  it("handles an empty keyword set without dividing by zero", () => {
    const result = summarizeCompetitor([]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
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
            { rank: 2, url: "https://example.com/page", domain: "example.com", title: "Example" },
            { rank: 5, url: "https://other.com/page", domain: "other.com", title: "Other" },
          ],
        },
      ],
      [
        "kw2",
        {
          keyword: "top software",
          cuid: "kw2",
          items: [{ rank: 1, url: "https://other.com/page", domain: "other.com", title: "Other" }],
        },
      ],
    ]);

    // No `await` here: the whole point is that resolveCompetitorRanking no
    // longer performs its own db fetch, so it can run synchronously over a
    // map computed once per request (see index.get.ts).
    const result = resolveCompetitorRanking(byKeyword, "example.com");

    expect(result).toEqual([
      { trackedKeywordCuid: "kw1", keyword: "best tools", rank: 2 },
      { trackedKeywordCuid: "kw2", keyword: "top software", rank: null },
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
        },
      ],
    ]);

    const resultA = resolveCompetitorRanking(byKeyword, "a.com");
    const resultB = resolveCompetitorRanking(byKeyword, "b.com");

    expect(resultA).toEqual([{ trackedKeywordCuid: "kw1", keyword: "best tools", rank: 1 }]);
    expect(resultB).toEqual([{ trackedKeywordCuid: "kw1", keyword: "best tools", rank: 2 }]);
  });
});

describe("suggestCompetitorDomains", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbResults = {
      project: { rootUrl: "https://mysite.com" },
      existing: [],
      declined: [],
      tracked: [],
      rankings: [],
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
          { rank: 1, url: "https://example.com/page1", domain: "example.com", title: "Example" },
          { rank: 2, url: "https://other.com/page", domain: "other.com", title: "Other" },
        ],
        date: "2026-07-19",
      },
      {
        serpKeywordId: 102,
        items: [
          { rank: 1, url: "https://example.com/page2", domain: "example.com", title: "Example" },
          { rank: 3, url: "https://other.com/page", domain: "other.com", title: "Other" },
        ],
        date: "2026-07-19",
      },
      {
        serpKeywordId: 103,
        items: [
          { rank: 2, url: "https://example.com/page3", domain: "example.com", title: "Example" },
          { rank: 4, url: "https://other.com/page", domain: "other.com", title: "Other" },
        ],
        date: "2026-07-19",
      },
    ];

    const suggestions = await suggestCompetitorDomains(projectId);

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
  });
});
