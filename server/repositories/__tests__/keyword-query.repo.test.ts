import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  earliestFirstSeenDate,
  findByCuidOrNormalizedQueries,
  listByNormalizedQueries,
  type KeywordQueryRow,
} from "#server/repositories/keyword-query.repo";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

const { whereMock } = vi.hoisted(() => ({
  whereMock: vi.fn<(whereClause: SQL | undefined) => Promise<unknown[]>>(),
}));

vi.mock("#server/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (whereClause: SQL | undefined) => whereMock(whereClause),
      }),
    }),
  },
}));

const pgDialect = new PgDialect();

function makeRow(
  overrides: Partial<KeywordQueryRow> & {
    id: number;
    cuid: string;
    query: string;
    normalizedQuery: string;
  },
): KeywordQueryRow {
  return {
    projectId: 42,
    firstSeenDate: "2026-01-10",
    lastSeenDate: "2026-04-10",
    targetPageId: null,
    targetPageUrl: null,
    createdAt: new Date("2026-01-10T00:00:00Z"),
    updatedAt: new Date("2026-04-10T00:00:00Z"),
    ...overrides,
  };
}

describe("keyword-query.repo scoped lookups", () => {
  beforeEach(() => {
    whereMock.mockReset();
  });

  describe("listByNormalizedQueries", () => {
    it("returns [] without querying when input is empty", async () => {
      const rows = await listByNormalizedQueries(42, []);
      expect(rows).toEqual([]);
      expect(whereMock).not.toHaveBeenCalled();
    });

    it("deduplicates normalized queries and preserves the unassigned row when requested", async () => {
      const expected = [
        makeRow({ id: 1, cuid: "kq_1", query: "SEO", normalizedQuery: "seo" }),
        makeRow({
          id: 2,
          cuid: "kq_unassigned",
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        }),
      ];
      whereMock.mockResolvedValueOnce(expected);

      const rows = await listByNormalizedQueries(42, [
        "seo",
        "seo",
        UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
      ]);

      expect(rows).toEqual(expected);
      expect(whereMock).toHaveBeenCalledTimes(1);
      const { sql: querySql, params } = pgDialect.sqlToQuery(
        whereMock.mock.calls[0]![0]!,
      );
      expect(querySql).toContain(`"keyword_queries"."project_id" = $1`);
      expect(querySql).toContain(`"keyword_queries"."normalized_query" in`);
      expect(params).toEqual([42, "seo", UNASSIGNED_KEYWORD_NORMALIZED_QUERY]);
    });

    it("chunks requests above 1,000 normalized queries into 1,000-row batches", async () => {
      const queries = Array.from({ length: 2_350 }, (_, i) => `query-${i}`);
      const chunkSizes: number[] = [];

      whereMock.mockImplementation(async (whereClause) => {
        const { params } = pgDialect.sqlToQuery(whereClause!);
        // First param is projectId; remaining params are the chunked queries
        const queriedKeys = params.slice(1) as string[];
        chunkSizes.push(queriedKeys.length);
        return queriedKeys.slice(0, 1).map((key, idx) =>
          makeRow({
            id: chunkSizes.length * 100 + idx,
            cuid: `kq_${key}`,
            query: key,
            normalizedQuery: key,
          }),
        );
      });

      const rows = await listByNormalizedQueries(42, queries);

      expect(whereMock).toHaveBeenCalledTimes(3);
      expect(chunkSizes).toEqual([1000, 1000, 350]);
      expect(rows.map((r) => r.normalizedQuery)).toEqual([
        "query-0",
        "query-1000",
        "query-2000",
      ]);
    });
  });

  describe("findByCuidOrNormalizedQueries", () => {
    it("returns [] without querying when both cuid and normalizedQueries are empty", async () => {
      expect(await findByCuidOrNormalizedQueries(42, {})).toEqual([]);
      expect(
        await findByCuidOrNormalizedQueries(42, {
          cuid: "",
          normalizedQueries: [],
        }),
      ).toEqual([]);
      expect(whereMock).not.toHaveBeenCalled();
    });

    it("queries by project_id AND (cuid OR normalized_query IN (...))", async () => {
      const candidate = makeRow({
        id: 7,
        cuid: "kq_target",
        query: "SEO Tool",
        normalizedQuery: "seo tool",
      });
      whereMock.mockResolvedValueOnce([candidate]);

      const rows = await findByCuidOrNormalizedQueries(42, {
        cuid: "kq_target",
        normalizedQueries: [
          UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
          "seo tool",
          "seo tool",
        ],
      });

      expect(rows).toEqual([candidate]);
      expect(whereMock).toHaveBeenCalledTimes(1);
      const { sql: querySql, params } = pgDialect.sqlToQuery(
        whereMock.mock.calls[0]![0]!,
      );
      expect(querySql).toContain(`"keyword_queries"."project_id" = $1`);
      expect(querySql).toContain(`"keyword_queries"."cuid" = $2`);
      expect(querySql).toContain(`"keyword_queries"."normalized_query" in`);
      expect(querySql).toContain(" or ");
      expect(params).toEqual([
        42,
        "kq_target",
        UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        "seo tool",
      ]);
    });

    it("omits OR when only cuid or only normalizedQueries is given", async () => {
      whereMock.mockResolvedValueOnce([]);
      await findByCuidOrNormalizedQueries(42, { cuid: "kq_only" });
      const cuidQuery = pgDialect.sqlToQuery(whereMock.mock.calls[0]![0]!);
      expect(cuidQuery.sql).not.toContain(" or ");
      expect(cuidQuery.params).toEqual([42, "kq_only"]);

      whereMock.mockResolvedValueOnce([]);
      await findByCuidOrNormalizedQueries(42, {
        normalizedQueries: ["only-query"],
      });
      const normQuery = pgDialect.sqlToQuery(whereMock.mock.calls[1]![0]!);
      expect(normQuery.sql).not.toContain(" or ");
      expect(normQuery.params).toEqual([42, "only-query"]);
    });
  });

  describe("earliestFirstSeenDate", () => {
    it("returns the project-wide MIN(first_seen_date) without excluding the unassigned row", async () => {
      whereMock.mockResolvedValueOnce([{ earliest: "2025-03-14" }]);

      const earliest = await earliestFirstSeenDate(42);

      expect(earliest).toBe("2025-03-14");
      expect(whereMock).toHaveBeenCalledTimes(1);
      const { sql: querySql, params } = pgDialect.sqlToQuery(
        whereMock.mock.calls[0]![0]!,
      );
      expect(querySql).toBe(`"keyword_queries"."project_id" = $1`);
      expect(querySql).not.toContain("normalized_query");
      expect(params).toEqual([42]);
    });

    it("returns null when no rows have a first_seen_date", async () => {
      whereMock.mockResolvedValueOnce([{ earliest: null }]);
      expect(await earliestFirstSeenDate(42)).toBeNull();

      whereMock.mockResolvedValueOnce([]);
      expect(await earliestFirstSeenDate(42)).toBeNull();
    });
  });
});
