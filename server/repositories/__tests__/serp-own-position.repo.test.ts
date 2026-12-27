import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findLatestWithFeatureItems,
  listRangeWithFeatureItems,
} from "#server/repositories/serp-own-position.repo";

const { executeMock, viewerSerpDepthMock } = vi.hoisted(() => ({
  executeMock:
    vi.fn<(sql: string, params: unknown[]) => Promise<unknown[][]>>(),
  viewerSerpDepthMock: vi.fn<(projectId: number) => Promise<number>>(),
}));

vi.mock("#server/db", async () => {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const postgresSchema = await import("#server/db/schema.postgres");
  const fakeClient = {
    options: {
      parsers: {} as Record<string, unknown>,
      serializers: {} as Record<string, unknown>,
    },
    unsafe: (query: string, params: unknown[]) => ({
      values: () => executeMock(query, params),
    }),
  };
  return {
    db: drizzle(fakeClient as never, { schema: postgresSchema }),
  };
});

vi.mock("#server/repositories/account-quota.repo", () => ({
  viewerSerpDepth: viewerSerpDepthMock,
}));

describe("serp-own-position.repo", () => {
  beforeEach(() => {
    executeMock.mockReset();
    viewerSerpDepthMock.mockReset();
    viewerSerpDepthMock.mockResolvedValue(100);
  });

  describe("listRangeWithFeatureItems", () => {
    it("returns [] without querying when serpKeywordIds is empty", async () => {
      const rows = await listRangeWithFeatureItems(
        [],
        "example.de",
        "2026-12-01",
        "2026-12-27",
        7,
      );

      expect(rows).toEqual([]);
      expect(executeMock).not.toHaveBeenCalled();
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
    });

    it("projects features and feature_items without items or ai_overview_sections, preserves visibleTo, and applies cutOwn", async () => {
      viewerSerpDepthMock.mockResolvedValue(30);
      const featureItemsDay1 = [
        {
          type: "ai_overview",
          rank: 1,
          domain: "example.de",
          url: "https://example.de/guide",
          title: "Guide",
          blockRankAbsolute: 1,
          rating: null,
          phone: null,
          cid: null,
        },
      ];
      const featureItemsDay2 = [
        {
          type: "compare_sites",
          rank: 2,
          domain: "example.de",
          url: "https://example.de/",
          title: "Example",
          blockRankAbsolute: 4,
          rating: null,
          phone: null,
          cid: null,
        },
      ];

      executeMock.mockImplementation(async (query) => {
        if (query.includes('from "serp_rankings"')) {
          return [
            [101, "2026-12-25", ["ai_overview"], featureItemsDay1, 50, 12000],
            [101, "2026-12-26", ["compare_sites"], featureItemsDay2, 50, 12500],
            [101, "2026-12-27", [], [], 50, 13000],
          ];
        }
        if (query.includes('from "serp_own_positions"')) {
          return [
            // Within viewer depth (30)
            [101, "2026-12-25", 8, "https://example.de/guide", "Guide", []],
            // Deeper than viewer depth (30) -> must be cut to null by cutOwn
            [101, "2026-12-26", 42, "https://example.de/deep", "Deep", []],
            // 2026-12-27 intentionally absent -> own: null (fallback trigger)
          ];
        }
        throw new Error(`Unexpected SQL: ${query}`);
      });

      const rows = await listRangeWithFeatureItems(
        [101],
        "example.de",
        "2026-12-25",
        "2026-12-27",
        7,
      );

      expect(executeMock).toHaveBeenCalledTimes(2);
      const rankingsCall = executeMock.mock.calls.find(([q]) =>
        q.includes('from "serp_rankings"'),
      );
      const ownCall = executeMock.mock.calls.find(([q]) =>
        q.includes('from "serp_own_positions"'),
      );
      expect(rankingsCall).toBeDefined();
      expect(ownCall).toBeDefined();

      const [rankingsQuery, rankingsParams] = rankingsCall!;
      // Narrow projection: includes features + feature_items, omits items & ai_overview_sections
      expect(rankingsQuery).toMatch(
        /^select "serp_keyword_id", "date", "features", "feature_items", "result_count", "se_results_count" from "serp_rankings" where /i,
      );
      for (const dropped of [
        "items",
        "ai_overview_sections",
        "fetched_at",
        "top_domain",
        "top_domain_rank",
        "check_url",
        "item_types",
        "spell_correction",
        "refinement_chips",
        "provider_task_id",
        "raw_storage_key",
      ]) {
        expect(rankingsQuery).not.toContain(`"${dropped}"`);
      }

      // Preserves visibleTo and ascending date order
      expect(rankingsQuery).toContain(
        'not exists (select 1 from "serp_day_withheld"',
      );
      expect(rankingsQuery).toContain('"serp_day_withheld"."project_id" = $1');
      expect(rankingsQuery).toMatch(/order by "serp_rankings"\."date"$/i);
      expect(rankingsParams).toEqual([7, 101, "2026-12-25", "2026-12-27"]);

      // Own positions query uses the passed domain & bounds
      expect(ownCall![1]).toEqual([
        101,
        "example.de",
        "2026-12-25",
        "2026-12-27",
      ]);

      // cutOwn ran against project 7's depth (30)
      expect(viewerSerpDepthMock).toHaveBeenCalledWith(7);
      expect(rows).toEqual([
        {
          serpKeywordId: 101,
          date: "2026-12-25",
          features: ["ai_overview"],
          featureItems: featureItemsDay1,
          resultCount: 50,
          seResultsCount: 12000,
          own: {
            rank: 8,
            url: "https://example.de/guide",
            title: "Guide",
            duplicateUrls: [],
          },
        },
        {
          serpKeywordId: 101,
          date: "2026-12-26",
          features: ["compare_sites"],
          featureItems: featureItemsDay2,
          resultCount: 50,
          seResultsCount: 12500,
          own: {
            rank: null,
            url: null,
            title: null,
            duplicateUrls: [],
          },
        },
        {
          serpKeywordId: 101,
          date: "2026-12-27",
          features: [],
          featureItems: [],
          resultCount: 50,
          seResultsCount: 13000,
          own: null,
        },
      ]);
    });

    it("omits serp_day_withheld and skips cutOwn when visibleToProject is undefined", async () => {
      executeMock.mockImplementation(async (query) => {
        if (query.includes('from "serp_rankings"')) {
          return [[101, "2026-12-26", [], [], 50, null]];
        }
        if (query.includes('from "serp_own_positions"')) {
          return [
            [101, "2026-12-26", 42, "https://example.de/deep", "Deep", []],
          ];
        }
        throw new Error(`Unexpected SQL: ${query}`);
      });

      const rows = await listRangeWithFeatureItems(
        [101],
        "example.de",
        "2026-12-26",
        "2026-12-26",
      );

      const rankingsCall = executeMock.mock.calls.find(([q]) =>
        q.includes('from "serp_rankings"'),
      )!;
      expect(rankingsCall[0]).not.toContain("serp_day_withheld");
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
      expect(rows[0]?.own?.rank).toBe(42);
    });
  });

  describe("findLatestWithFeatureItems", () => {
    it("returns undefined without loading own positions when no visible ranking row exists", async () => {
      executeMock.mockResolvedValueOnce([]);

      const row = await findLatestWithFeatureItems(101, "example.de", 7);

      expect(row).toBeUndefined();
      expect(executeMock).toHaveBeenCalledTimes(1);
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
    });

    it("projects latest summary + feature_items without items or ai_overview_sections, preserves visibleTo, and applies cutOwn", async () => {
      viewerSerpDepthMock.mockResolvedValue(30);
      const fetchedAt = new Date("2026-12-27T04:15:00.000Z");
      const featureItems = [
        {
          type: "compare_sites",
          rank: 1,
          domain: "example.de",
          url: "https://example.de/",
          title: "Example",
          blockRankAbsolute: 3,
          rating: null,
          phone: null,
          cid: null,
        },
      ];

      executeMock.mockResolvedValueOnce([
        [
          101,
          "2026-12-27",
          ["compare_sites"],
          featureItems,
          fetchedAt.toISOString(),
          50,
          9000,
        ],
      ]);
      executeMock.mockResolvedValueOnce([
        [101, "2026-12-27", 45, "https://example.de/p", "P", []],
      ]);

      const row = await findLatestWithFeatureItems(101, "example.de", 7);

      expect(executeMock).toHaveBeenCalledTimes(2);
      const [rankingsQuery, rankingsParams] = executeMock.mock.calls[0]!;
      expect(rankingsQuery).toMatch(
        /^select "serp_keyword_id", "date", "features", "feature_items", "fetched_at", "result_count", "se_results_count" from "serp_rankings" where /i,
      );
      expect(rankingsQuery).not.toContain('"items"');
      expect(rankingsQuery).not.toContain('"ai_overview_sections"');
      expect(rankingsQuery).toContain(
        'not exists (select 1 from "serp_day_withheld"',
      );
      expect(rankingsQuery).toMatch(
        /order by "serp_rankings"\."date" desc limit \$3$/i,
      );
      expect(rankingsParams).toEqual([101, 7, 1]);

      expect(viewerSerpDepthMock).toHaveBeenCalledWith(7);
      expect(row).toEqual({
        serpKeywordId: 101,
        date: "2026-12-27",
        features: ["compare_sites"],
        featureItems,
        fetchedAt,
        resultCount: 50,
        seResultsCount: 9000,
        // Rank 45 was cut to null by viewer depth 30
        own: {
          rank: null,
          url: null,
          title: null,
          duplicateUrls: [],
        },
      });
    });
  });
});
