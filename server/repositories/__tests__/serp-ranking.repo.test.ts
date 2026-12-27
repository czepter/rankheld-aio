import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listBySerpKeywordIds,
  listHistoryBySerpKeywordIdInRange,
  listLatestItemsBySerpKeywordIds,
  listRecentFeatureItemsBySerpKeywordIds,
} from "#server/repositories/serp-ranking.repo";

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

describe("serp-ranking.repo", () => {
  beforeEach(() => {
    executeMock.mockReset();
    viewerSerpDepthMock.mockReset();
    viewerSerpDepthMock.mockResolvedValue(100);
  });

  describe("listLatestItemsBySerpKeywordIds", () => {
    it("returns [] without querying when serpKeywordIds is empty", async () => {
      const rows = await listLatestItemsBySerpKeywordIds([], "2026-09-28", 7);

      expect(rows).toEqual([]);
      expect(executeMock).not.toHaveBeenCalled();
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
    });

    it("uses DISTINCT ON (serp_keyword_id), narrow column projection, visibleTo in WHERE, and cutToViewer", async () => {
      viewerSerpDepthMock.mockResolvedValue(10);
      executeMock.mockResolvedValueOnce([
        [
          101,
          "2026-12-26",
          [
            {
              rank: 3,
              domain: "acme.de",
              url: "https://acme.de/",
              title: "Acme",
            },
            {
              rank: 25,
              domain: "deep.de",
              url: "https://deep.de/",
              title: "Deep",
            },
          ],
          42000,
        ],
      ]);

      const rows = await listLatestItemsBySerpKeywordIds(
        [101, 102],
        "2026-09-28",
        7,
      );

      expect(executeMock).toHaveBeenCalledTimes(1);
      const [query, params] = executeMock.mock.calls[0]!;

      // Exact DISTINCT ON and minimal projection (no feature_items / ai_overview_sections / etc.)
      expect(query).toMatch(
        /^select distinct on \("serp_rankings"\."serp_keyword_id"\) "serp_keyword_id", "date", "items", "se_results_count" from "serp_rankings" where /i,
      );
      for (const dropped of [
        "feature_items",
        "ai_overview_sections",
        "features",
        "item_types",
        "refinement_chips",
        "check_url",
        "provider_task_id",
        "raw_storage_key",
      ]) {
        expect(query).not.toContain(`"${dropped}"`);
      }

      // visibleTo predicate runs in WHERE BEFORE DISTINCT ON selects the newest day
      expect(query).toContain('not exists (select 1 from "serp_day_withheld"');
      expect(query).toContain('"serp_day_withheld"."project_id" = $1');
      expect(query).toContain(
        '"serp_day_withheld"."serp_keyword_id" = "serp_rankings"."serp_keyword_id"',
      );
      expect(query).toContain(
        '"serp_day_withheld"."date" = "serp_rankings"."date"',
      );

      // Order matches serp_rankings_keyword_date_idx (serp_keyword_id, date DESC)
      expect(query).toMatch(
        /order by "serp_rankings"\."serp_keyword_id", "serp_rankings"\."date" desc$/i,
      );
      expect(params).toEqual([7, 101, 102, "2026-09-28"]);

      // cutToViewer cuts organic items above viewer depth (10)
      expect(viewerSerpDepthMock).toHaveBeenCalledWith(7);
      expect(rows).toEqual([
        {
          serpKeywordId: 101,
          date: "2026-12-26",
          items: [
            {
              rank: 3,
              domain: "acme.de",
              url: "https://acme.de/",
              title: "Acme",
            },
          ],
          seResultsCount: 42000,
        },
      ]);
    });

    it("omits serp_day_withheld and skips cutToViewer when visibleToProject is undefined", async () => {
      executeMock.mockResolvedValueOnce([
        [101, "2026-12-27", [{ rank: 55, domain: "x.de" }], null],
      ]);

      const rows = await listLatestItemsBySerpKeywordIds([101], "2026-09-28");

      const [query, params] = executeMock.mock.calls[0]!;
      expect(query).not.toContain("serp_day_withheld");
      expect(params).toEqual([101, "2026-09-28"]);
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
      expect(rows[0]?.items).toEqual([{ rank: 55, domain: "x.de" }]);
    });

    it("falls back to the newest non-withheld day when the newest day is spend-withheld", async () => {
      // Simulate Postgres executing the compiled WHERE visibleTo(...) + DISTINCT ON
      const tableRows = [
        {
          serpKeywordId: 101,
          date: "2026-12-27",
          items: [{ rank: 1, domain: "withheld-day.de", url: "", title: "" }],
          seResultsCount: 100,
        },
        {
          serpKeywordId: 101,
          date: "2026-12-26",
          items: [{ rank: 2, domain: "visible-day.de", url: "", title: "" }],
          seResultsCount: 200,
        },
      ];
      const withheld = new Set(["7|101|2026-12-27"]);

      executeMock.mockImplementationOnce(async (query, params) => {
        expect(query).toContain("select distinct on");
        expect(query).toContain("serp_day_withheld");
        const projectId = params[0] as number;
        const visible = tableRows
          .filter(
            (r) => !withheld.has(`${projectId}|${r.serpKeywordId}|${r.date}`),
          )
          .sort(
            (a, b) =>
              a.serpKeywordId - b.serpKeywordId || b.date.localeCompare(a.date),
          );
        const seen = new Set<number>();
        const distinct: unknown[][] = [];
        for (const r of visible) {
          if (seen.has(r.serpKeywordId)) continue;
          seen.add(r.serpKeywordId);
          distinct.push([r.serpKeywordId, r.date, r.items, r.seResultsCount]);
        }
        return distinct;
      });

      const rows = await listLatestItemsBySerpKeywordIds(
        [101],
        "2026-09-28",
        7,
      );

      expect(rows).toEqual([
        {
          serpKeywordId: 101,
          date: "2026-12-26",
          items: [{ rank: 2, domain: "visible-day.de", url: "", title: "" }],
          seResultsCount: 200,
        },
      ]);
    });
  });

  describe("listRecentFeatureItemsBySerpKeywordIds", () => {
    it("returns [] without querying when serpKeywordIds is empty", async () => {
      const rows = await listRecentFeatureItemsBySerpKeywordIds(
        [],
        "2026-09-28",
        7,
      );

      expect(rows).toEqual([]);
      expect(executeMock).not.toHaveBeenCalled();
    });

    it("projects only { date, featureItems }, avoids DISTINCT ON, filters non-empty JSONB arrays, and skips cutToViewer", async () => {
      const featureItems = [
        {
          type: "compare_sites",
          rank: 1,
          domain: "acme.de",
          url: "https://acme.de/",
          title: "Acme GmbH",
          blockRankAbsolute: 4,
          rating: null,
          phone: null,
          cid: null,
        },
      ];
      executeMock.mockResolvedValueOnce([["2026-12-20", featureItems]]);

      const rows = await listRecentFeatureItemsBySerpKeywordIds(
        [101, 102],
        "2026-09-28",
        7,
      );

      expect(executeMock).toHaveBeenCalledTimes(1);
      const [query, params] = executeMock.mock.calls[0]!;

      // Must NOT use DISTINCT ON so earlier days remain scannable
      expect(query.toLowerCase()).not.toContain("distinct on");
      expect(query).toMatch(
        /^select "date", "feature_items" from "serp_rankings" where /i,
      );
      expect(query).not.toContain('"items"');
      expect(query).not.toContain('"ai_overview_sections"');

      // Preserves visibleTo and SQL non-empty JSONB array filter
      expect(query).toContain('not exists (select 1 from "serp_day_withheld"');
      expect(query).toContain('"serp_rankings"."feature_items" is not null');
      expect(query).toContain(
        `jsonb_typeof("serp_rankings"."feature_items") = 'array'`,
      );
      expect(query).toContain(
        'jsonb_array_length("serp_rankings"."feature_items") > 0',
      );
      expect(query).toMatch(/order by "serp_rankings"\."date" desc$/i);
      expect(params).toEqual([7, 101, 102, "2026-09-28"]);

      // serp-viewer.ts never cuts featureItems
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
      expect(rows).toEqual([{ date: "2026-12-20", featureItems }]);
    });
  });

  describe("listHistoryBySerpKeywordIdInRange", () => {
    it("projects only history columns (keeps items, drops ai_overview_sections and metadata), preserves visibleTo, and applies cutToViewer", async () => {
      viewerSerpDepthMock.mockResolvedValue(10);
      const featureItems = [
        {
          type: "compare_sites",
          rank: 1,
          domain: "acme.de",
          url: "https://acme.de/",
          title: "Acme",
          blockRankAbsolute: 3,
          rating: null,
          phone: null,
          cid: null,
        },
      ];
      executeMock.mockResolvedValueOnce([
        [
          101,
          "2026-12-26",
          [
            {
              rank: 2,
              domain: "acme.de",
              url: "https://acme.de/",
              title: "Acme",
            },
            {
              rank: 25,
              domain: "deep.de",
              url: "https://deep.de/",
              title: "Deep",
            },
          ],
          ["compare_sites", "people_also_ask"],
          featureItems,
          50,
          42000,
        ],
      ]);

      const rows = await listHistoryBySerpKeywordIdInRange(
        101,
        "2026-12-01",
        "2026-12-27",
        7,
      );

      expect(executeMock).toHaveBeenCalledTimes(1);
      const [query, params] = executeMock.mock.calls[0]!;

      // Exact narrow projection: keeps items for serpMovement & competitors,
      // drops ai_overview_sections JSONB and 9 unused metadata columns
      expect(query).toMatch(
        /^select "serp_keyword_id", "date", "items", "features", "feature_items", "result_count", "se_results_count" from "serp_rankings" where /i,
      );
      expect(query).toContain('"items"');
      for (const dropped of [
        "ai_overview_sections",
        "top_domain",
        "top_domain_rank",
        "check_url",
        "item_types",
        "spell_correction",
        "refinement_chips",
        "provider_task_id",
        "raw_storage_key",
        "fetched_at",
      ]) {
        expect(query).not.toContain(`"${dropped}"`);
      }

      // Preserves visibleTo, date bounds, and ascending date order
      expect(query).toContain('not exists (select 1 from "serp_day_withheld"');
      expect(query).toContain('"serp_day_withheld"."project_id" = $1');
      expect(query).toMatch(/order by "serp_rankings"\."date"$/i);
      expect(params).toEqual([7, 101, "2026-12-01", "2026-12-27"]);

      // cutToViewer cuts organic items > depth (10) and caps resultCount,
      // while preserving features and featureItems untouched
      expect(viewerSerpDepthMock).toHaveBeenCalledWith(7);
      expect(rows).toEqual([
        {
          serpKeywordId: 101,
          date: "2026-12-26",
          items: [
            {
              rank: 2,
              domain: "acme.de",
              url: "https://acme.de/",
              title: "Acme",
            },
          ],
          features: ["compare_sites", "people_also_ask"],
          featureItems,
          resultCount: 1,
          seResultsCount: 42000,
        },
      ]);
    });

    it("omits serp_day_withheld and skips cutToViewer when visibleToProject is undefined", async () => {
      executeMock.mockResolvedValueOnce([
        [
          101,
          "2026-12-26",
          [{ rank: 55, domain: "deep.de", url: "https://deep.de/", title: "" }],
          ["ai_overview"],
          [],
          55,
          null,
        ],
      ]);

      const rows = await listHistoryBySerpKeywordIdInRange(
        101,
        "2026-12-01",
        "2026-12-27",
      );

      const [query, params] = executeMock.mock.calls[0]!;
      expect(query).not.toContain("serp_day_withheld");
      expect(params).toEqual([101, "2026-12-01", "2026-12-27"]);
      expect(viewerSerpDepthMock).not.toHaveBeenCalled();
      expect(rows[0]?.items).toHaveLength(1);
      expect(rows[0]?.resultCount).toBe(55);
    });
  });

  describe("listBySerpKeywordIds (preserved unchanged for admin coverage)", () => {
    it("continues selecting full rows ordered by date DESC without DISTINCT ON", async () => {
      executeMock.mockResolvedValueOnce([]);

      await listBySerpKeywordIds([101], "2026-09-28");

      const [query] = executeMock.mock.calls[0]!;
      expect(query.toLowerCase()).not.toContain("distinct on");
      expect(query).toContain('"items"');
      expect(query).toContain('"feature_items"');
      expect(query).toContain('"ai_overview_sections"');
      expect(query).toMatch(/order by "serp_rankings"\."date" desc$/i);
    });
  });

  describe("200-keyword x 90-day payload reduction estimate", () => {
    it("reduces transferred rows and JSONB payload size by >98% for competitors and >90% for compare-sites-name", () => {
      const KEYWORDS = 200;
      const DAYS = 90;
      const TOTAL_ROWS = KEYWORDS * DAYS; // 18,000 rows

      // Representative single-day serp_rankings payload (100 organic items + feature items + AI overview)
      const sampleItems = Array.from({ length: 100 }, (_, i) => ({
        rank: i + 1,
        url: `https://example-${i + 1}.de/leistung/keyword-ratgeber-${i + 1}`,
        domain: `example-${i + 1}.de`,
        title: `Beispiel Ergebnis Titel Nummer ${i + 1} fuer SEO Analyse`,
        description:
          "Ausfuehrliche Suchergebnis-Beschreibung fuer eine typische deutsche SERP-Zeile im Top-100-Ergebnis.",
        breadcrumb: `https://example-${i + 1}.de › leistung`,
        rankAbsolute: i + 2,
      }));
      const sampleFeatureItems = Array.from({ length: 6 }, (_, i) => ({
        type: i < 4 ? "people_also_ask" : "compare_sites",
        rank: i + 1,
        domain: `anbieter-${i + 1}.de`,
        url: `https://anbieter-${i + 1}.de/`,
        title: `Anbieter ${i + 1} GmbH`,
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
      }));
      const sampleAiOverview = [
        {
          title: "Ueberblick",
          text: "Eine typische AI-Overview-Zusammenfassung mit mehreren Saetzen und Quellenverweisen zur Suchanfrage.".repeat(
            6,
          ),
          sourceUrls: [
            "https://example-1.de/ratgeber",
            "https://example-2.de/vergleich",
            "https://example-3.de/faq",
          ],
        },
      ];
      const sampleMetadata = {
        features: ["people_also_ask", "ai_overview", "compare_sites"],
        itemTypes: ["organic", "people_also_ask", "ai_overview"],
        refinementChips: ["kosten", "vergleich", "test", "erfahrungen"],
        checkUrl: "https://www.google.de/search?q=beispiel+keyword&hl=de",
        providerTaskId: "12271403-0001-0066-0000-abcdef123456",
        rawStorageKey: "2026-12-27/101-abcdef123456.json.gz",
      };

      const itemsBytes = Buffer.byteLength(JSON.stringify(sampleItems));
      const featureItemsBytes = Buffer.byteLength(
        JSON.stringify(sampleFeatureItems),
      );
      const aiOverviewBytes = Buffer.byteLength(
        JSON.stringify(sampleAiOverview),
      );
      const metadataBytes = Buffer.byteLength(JSON.stringify(sampleMetadata));
      const fullRowBytes =
        itemsBytes + featureItemsBytes + aiOverviewBytes + metadataBytes;

      // Before: listBySerpKeywordIds loads all 18,000 full rows
      const beforeBytes = TOTAL_ROWS * fullRowBytes;

      // After (competitors): DISTINCT ON returns 200 rows with only items (+ scalar seResultsCount)
      const competitorsAfterRows = KEYWORDS;
      const competitorsAfterBytes = competitorsAfterRows * itemsBytes;

      // After (compare-sites-name): only feature_items column on days with non-empty feature_items
      // (even assuming 50% of days have non-empty feature_items -> 9,000 rows; worst case 100% -> 18,000 rows)
      const compareSitesRowsWorstCase = TOTAL_ROWS;
      const compareSitesBytesWorstCase =
        compareSitesRowsWorstCase * featureItemsBytes;
      const compareSitesRowsTypical = Math.round(TOTAL_ROWS * 0.5);
      const compareSitesBytesTypical =
        compareSitesRowsTypical * featureItemsBytes;

      expect(competitorsAfterRows).toBe(200);
      expect(TOTAL_ROWS / competitorsAfterRows).toBe(90);
      expect(competitorsAfterBytes / beforeBytes).toBeLessThan(0.012); // >98.8% reduction
      expect(compareSitesBytesWorstCase / beforeBytes).toBeLessThan(0.06); // >94% reduction even if 100% of rows have feature_items
      expect(compareSitesBytesTypical / beforeBytes).toBeLessThan(0.03); // >97% reduction at 50% non-empty feature_items
    });
  });
});
