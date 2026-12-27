import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  aggregateQueryDatesByProperties,
  aggregateQueryPageDatesByProperties,
  earliestFirstSeenDate,
  findByCuidOrNormalizedQueries,
  listByNormalizedQueries,
  upsertKeywordQueriesChunk,
  type KeywordQueryRow,
} from "#server/repositories/keyword-query.repo";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

type CapturedSelect = {
  fields: Record<string, unknown> | undefined;
  table: unknown;
  whereClause: SQL | undefined;
  groupByCols: unknown[];
};

type CapturedInsert = {
  table: unknown;
  values: unknown;
  conflictConfig: {
    target: unknown;
    set: Record<string, unknown>;
  } | null;
};

const { whereMock, selectCalls, insertCalls, executeSelectMock } = vi.hoisted(
  () => ({
    whereMock: vi.fn<(whereClause: SQL | undefined) => Promise<unknown[]>>(),
    selectCalls: [] as CapturedSelect[],
    insertCalls: [] as CapturedInsert[],
    executeSelectMock: vi.fn<() => Promise<unknown[]>>(),
  }),
);

vi.mock("#server/db", () => ({
  db: {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => ({
        where: (whereClause: SQL | undefined) => {
          const entry: CapturedSelect = {
            fields,
            table,
            whereClause,
            groupByCols: [],
          };
          selectCalls.push(entry);
          return Object.assign(
            Promise.resolve().then(() => whereMock(whereClause)),
            {
              groupBy: (...cols: unknown[]) => {
                entry.groupByCols = cols;
                return {
                  execute: () => executeSelectMock(),
                };
              },
            },
          );
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        const entry: CapturedInsert = {
          table,
          values,
          conflictConfig: null,
        };
        insertCalls.push(entry);
        return {
          onConflictDoUpdate: (config: {
            target: unknown;
            set: Record<string, unknown>;
          }) => {
            entry.conflictConfig = config;
            return {
              execute: async () => undefined,
            };
          },
        };
      },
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
    executeSelectMock.mockReset();
    selectCalls.length = 0;
    insertCalls.length = 0;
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

  describe("aggregateQueryDatesByProperties", () => {
    it("returns [] without querying when propertyIds is empty", async () => {
      const rows = await aggregateQueryDatesByProperties([]);
      expect(rows).toEqual([]);
      expect(selectCalls).toHaveLength(0);
    });

    it("omits date bounds when range is not provided", async () => {
      executeSelectMock.mockResolvedValueOnce([]);

      await aggregateQueryDatesByProperties([10, 11]);

      expect(selectCalls).toHaveLength(1);
      const call = selectCalls[0]!;
      const { sql: whereSql, params } = pgDialect.sqlToQuery(call.whereClause!);
      expect(whereSql).toBe(
        `"gsc_daily_query"."project_gsc_property_id" in ($1, $2)`,
      );
      expect(params).toEqual([10, 11]);
      expect(call.groupByCols).toHaveLength(1);
      expect(pgDialect.sqlToQuery(call.groupByCols[0] as SQL).sql).toBe(
        `"gsc_daily_query"."query"`,
      );
    });

    it("applies startDate and endDate predicates when range is provided", async () => {
      executeSelectMock.mockResolvedValueOnce([]);

      await aggregateQueryDatesByProperties([10], {
        startDate: "2026-07-01",
        endDate: "2026-07-15",
      });

      expect(selectCalls).toHaveLength(1);
      const { sql: whereSql, params } = pgDialect.sqlToQuery(
        selectCalls[0]!.whereClause!,
      );
      expect(whereSql).toContain(
        `"gsc_daily_query"."project_gsc_property_id" in ($1)`,
      );
      expect(whereSql).toContain(`"gsc_daily_query"."date" >= $2`);
      expect(whereSql).toContain(`"gsc_daily_query"."date" <= $3`);
      expect(params).toEqual([10, "2026-07-01", "2026-07-15"]);
    });

    it("supports partial startDate-only and endDate-only ranges", async () => {
      executeSelectMock.mockResolvedValueOnce([]);
      await aggregateQueryDatesByProperties([10], { startDate: "2026-07-01" });
      const startOnly = pgDialect.sqlToQuery(selectCalls[0]!.whereClause!);
      expect(startOnly.sql).toContain(`"gsc_daily_query"."date" >= $2`);
      expect(startOnly.sql).not.toContain(`"gsc_daily_query"."date" <=`);
      expect(startOnly.params).toEqual([10, "2026-07-01"]);

      executeSelectMock.mockResolvedValueOnce([]);
      await aggregateQueryDatesByProperties([10], { endDate: "2026-07-15" });
      const endOnly = pgDialect.sqlToQuery(selectCalls[1]!.whereClause!);
      expect(endOnly.sql).not.toContain(`"gsc_daily_query"."date" >=`);
      expect(endOnly.sql).toContain(`"gsc_daily_query"."date" <= $2`);
      expect(endOnly.params).toEqual([10, "2026-07-15"]);
    });
  });

  describe("aggregateQueryPageDatesByProperties", () => {
    it("returns [] without querying when propertyIds is empty", async () => {
      const rows = await aggregateQueryPageDatesByProperties([]);
      expect(rows).toEqual([]);
      expect(selectCalls).toHaveLength(0);
    });

    it("selects only query + MIN/MAX(date), groups only by query, and omits page_url and metric aggregates", async () => {
      executeSelectMock.mockResolvedValueOnce([]);

      await aggregateQueryPageDatesByProperties([7], {
        startDate: "2026-07-10",
        endDate: "2026-07-20",
      });

      expect(selectCalls).toHaveLength(1);
      const call = selectCalls[0]!;
      expect(Object.keys(call.fields ?? {}).sort()).toEqual([
        "firstSeenDate",
        "lastSeenDate",
        "query",
      ]);

      const renderedSelect = Object.values(call.fields ?? {})
        .map((expr) => pgDialect.sqlToQuery(expr as SQL).sql)
        .join(" | ");
      expect(renderedSelect).toContain(`"gsc_daily_query_page"."query"`);
      expect(renderedSelect).toContain(`MIN("gsc_daily_query_page"."date")`);
      expect(renderedSelect).toContain(`MAX("gsc_daily_query_page"."date")`);
      expect(renderedSelect).not.toContain("page_url");
      expect(renderedSelect).not.toContain("page_id");
      expect(renderedSelect).not.toContain("clicks");
      expect(renderedSelect).not.toContain("impressions");
      expect(renderedSelect).not.toContain("position");

      expect(call.groupByCols).toHaveLength(1);
      const groupBySql = pgDialect.sqlToQuery(call.groupByCols[0] as SQL).sql;
      expect(groupBySql).toBe(`"gsc_daily_query_page"."query"`);
      expect(groupBySql).not.toContain("page_url");

      const { sql: whereSql, params } = pgDialect.sqlToQuery(call.whereClause!);
      expect(whereSql).toContain(
        `"gsc_daily_query_page"."project_gsc_property_id" in ($1)`,
      );
      expect(whereSql).toContain(`"gsc_daily_query_page"."date" >= $2`);
      expect(whereSql).toContain(`"gsc_daily_query_page"."date" <= $3`);
      expect(params).toEqual([7, "2026-07-10", "2026-07-20"]);
    });

    it("omits date bounds when range is not provided", async () => {
      executeSelectMock.mockResolvedValueOnce([]);

      await aggregateQueryPageDatesByProperties([7]);

      expect(selectCalls).toHaveLength(1);
      const { sql: whereSql, params } = pgDialect.sqlToQuery(
        selectCalls[0]!.whereClause!,
      );
      expect(whereSql).toBe(
        `"gsc_daily_query_page"."project_gsc_property_id" in ($1)`,
      );
      expect(params).toEqual([7]);
    });
  });

  describe("upsertKeywordQueriesChunk", () => {
    it("skips db.insert when rows is empty", async () => {
      await upsertKeywordQueriesChunk(42, []);
      expect(insertCalls).toHaveLength(0);
    });

    it("uses NULL-safe monotonic LEAST/GREATEST dates, NULL-safe earliest-seen query casing, and never touches targetPage columns", async () => {
      await upsertKeywordQueriesChunk(42, [
        {
          query: "SEO Tool",
          normalizedQuery: "seo tool",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-15",
        },
      ]);

      expect(insertCalls).toHaveLength(1);
      const call = insertCalls[0]!;
      expect(call.values).toEqual([
        {
          projectId: 42,
          query: "SEO Tool",
          normalizedQuery: "seo tool",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-15",
        },
      ]);

      const set = call.conflictConfig!.set;
      expect(Object.keys(set).sort()).toEqual([
        "firstSeenDate",
        "lastSeenDate",
        "query",
        "updatedAt",
      ]);
      expect(set).not.toHaveProperty("targetPageId");
      expect(set).not.toHaveProperty("targetPageUrl");

      const normalizeWs = (s: string) => s.replace(/\s+/g, " ").trim();

      const firstSeenSql = normalizeWs(
        pgDialect.sqlToQuery(set.firstSeenDate as SQL).sql,
      );
      expect(firstSeenSql).toBe(
        `LEAST( COALESCE("keyword_queries"."first_seen_date", EXCLUDED.first_seen_date), EXCLUDED.first_seen_date )`,
      );

      const lastSeenSql = normalizeWs(
        pgDialect.sqlToQuery(set.lastSeenDate as SQL).sql,
      );
      expect(lastSeenSql).toBe(
        `GREATEST( COALESCE("keyword_queries"."last_seen_date", EXCLUDED.last_seen_date), EXCLUDED.last_seen_date )`,
      );

      const querySql = normalizeWs(pgDialect.sqlToQuery(set.query as SQL).sql);
      expect(querySql).toBe(
        `CASE WHEN "keyword_queries"."first_seen_date" IS NULL OR EXCLUDED.first_seen_date < "keyword_queries"."first_seen_date" THEN EXCLUDED.query ELSE "keyword_queries"."query" END`,
      );
    });
  });
});
