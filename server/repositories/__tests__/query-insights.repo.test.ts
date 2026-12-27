/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

type CapturedQuery = { sql: string; params: unknown[] };

const pgDialect = new PgDialect();

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  rows: [] as unknown[],
}));

vi.mock("#server/db", () => ({
  db: {
    execute: async (query: SQL) => {
      queryState.captured.push(pgDialect.sqlToQuery(query));
      return queryState.rows;
    },
  },
}));

import {
  chanceRowsBelowMean,
  queryCombinedInsightsBase,
  queryPositionBucketsAndOpportunities,
} from "#server/repositories/query-insights.repo";
import type { BrandScope } from "#server/repositories/gsc-daily-query.repo";

function normalizeSql(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const BRAND_SCOPE: BrandScope = {
  segment: "non_brand",
  spec: {
    terms: ["rankheld"],
    rules: [],
  },
};

describe("query-insights.repo queryPositionBucketsAndOpportunities", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("short-circuits without querying when propertyIds is empty", async () => {
    const result = await queryPositionBucketsAndOpportunities(
      [],
      "2026-04-01",
      "2026-06-30",
      "all",
      25,
    );
    expect(result).toEqual({ buckets: [], opportunities: [] });
    expect(queryState.captured).toHaveLength(0);
  });

  it("scans gsc_daily_query once via a shared totals CTE + discriminated UNION ALL with deterministic opportunity ordering", async () => {
    await queryPositionBucketsAndOpportunities(
      [10, 20],
      "2026-04-01",
      "2026-06-30",
      "all",
      25,
    );

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    const sqlText = normalizeSql(compiled.sql);

    // Single hypertable scan via WITH totals AS (...)
    expect(sqlText).toContain("WITH totals AS (");
    expect(sqlText.match(/FROM "gsc_daily_query"/g)).toHaveLength(1);
    expect(sqlText).toContain(
      'HAVING SUM("gsc_daily_query"."impressions") > 0',
    );

    const branches = sqlText.split("UNION ALL");
    expect(branches).toHaveLength(2);

    const [bucketBranch, opportunityBranch] = branches;
    expect(bucketBranch).toContain("'bucket'::text AS kind");
    expect(bucketBranch).toContain("WHERE position IS NOT NULL");
    expect(bucketBranch).toContain("GROUP BY 2");

    expect(opportunityBranch).toContain("'opportunity'::text AS kind");
    expect(opportunityBranch).toContain("WHERE ctr < bucket_ctr");
    expect(opportunityBranch).toContain(
      'ORDER BY impressions DESC, query COLLATE "C" ASC LIMIT $5',
    );

    expect(compiled.params).toEqual([10, 20, "2026-04-01", "2026-06-30", 25]);
  });

  it("targets gsc_daily_query_country when country !== 'all' and applies brand scope", async () => {
    await queryPositionBucketsAndOpportunities(
      [7],
      "2026-04-01",
      "2026-06-30",
      "deu",
      15,
      BRAND_SCOPE,
    );

    expect(queryState.captured).toHaveLength(1);
    const sqlText = normalizeSql(queryState.captured[0]!.sql);

    expect(sqlText).toContain('FROM "gsc_daily_query_country"');
    expect(sqlText).not.toContain('FROM "gsc_daily_query"');
    expect(sqlText).toContain('"gsc_daily_query_country"."country" =');
    expect(queryState.captured[0]!.params).toContain("deu");
    expect(queryState.captured[0]!.params).toContain("rankheld");
    expect(queryState.captured[0]!.params.at(-1)).toBe(15);
  });

  it("partitions discriminated rows and coerces stringified numeric columns", async () => {
    queryState.rows = [
      {
        kind: "bucket",
        bucket: "top3",
        queries: "12",
        clicks: "340",
        impressions: "5000",
        query: null,
        ctr: null,
        position: null,
        bucketCtr: null,
      },
      {
        kind: "bucket",
        bucket: "top4to10",
        queries: "40",
        clicks: "180",
        impressions: "9000",
        query: null,
        ctr: null,
        position: null,
        bucketCtr: null,
      },
      {
        kind: "opportunity",
        bucket: null,
        queries: null,
        clicks: "5",
        impressions: "1200",
        query: "seo checklist",
        ctr: "0.0041666667",
        position: "2.4",
        bucketCtr: "0.08",
      },
    ];

    const result = await queryPositionBucketsAndOpportunities(
      [1],
      "2026-04-01",
      "2026-06-30",
      "all",
      25,
    );

    expect(result).toEqual({
      buckets: [
        { bucket: "top3", queries: 12, clicks: 340, impressions: 5000 },
        { bucket: "top4to10", queries: 40, clicks: 180, impressions: 9000 },
      ],
      opportunities: [
        {
          query: "seo checklist",
          clicks: 5,
          impressions: 1200,
          ctr: 0.0041666667,
          position: 2.4,
          bucketCtr: 0.08,
        },
      ],
    });
  });
});

describe("query-insights.repo queryCombinedInsightsBase", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("short-circuits without querying when propertyIds is empty", async () => {
    const result = await queryCombinedInsightsBase(
      [],
      "2026-04-01",
      "2026-06-30",
      "all",
      ["seo"],
    );
    expect(result).toEqual({ buckets: [], chanceSums: [], overlap: [] });
    expect(queryState.captured).toHaveLength(0);
  });

  it("scans gsc_daily_query once with jsonb_array_elements_text + LEFT JOIN (no ::text[], no NOT IN)", async () => {
    const bingKeys = ["seo audit", "keyword research", "seo audit"];
    await queryCombinedInsightsBase(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      bingKeys,
    );

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    const sqlText = normalizeSql(compiled.sql);

    // Single hypertable scan
    expect(sqlText).toContain("WITH totals AS (");
    expect(sqlText.match(/FROM "gsc_daily_query"/g)).toHaveLength(1);
    expect(sqlText).toContain(
      'HAVING SUM("gsc_daily_query"."impressions") > 0',
    );

    // JSONB parameter expansion + LEFT JOIN post-GROUP BY — never ::text[] or NOT IN
    expect(sqlText).toContain(
      "bing_keys AS ( SELECT DISTINCT val AS key FROM jsonb_array_elements_text($4::jsonb) AS t(val) )",
    );
    expect(sqlText).toContain("LEFT JOIN bing_keys bk ON bk.key =");
    expect(sqlText).not.toContain("::text[]");
    expect(sqlText).not.toContain("unnest(");
    expect(sqlText).not.toContain("NOT IN");

    // 3 discriminated UNION ALL branches from classified
    const branches = sqlText.split("UNION ALL");
    expect(branches).toHaveLength(3);
    expect(branches[0]).toContain("'bucket'::text AS kind");
    expect(branches[0]).toContain("WHERE position IS NOT NULL");
    expect(branches[1]).toContain("'chance_sum'::text AS kind");
    expect(branches[1]).toContain(
      "WHERE position IS NOT NULL AND position <= 10 AND matched_key IS NULL",
    );
    expect(branches[2]).toContain("'overlap'::text AS kind");
    expect(branches[2]).toContain("WHERE matched_key IS NOT NULL");

    expect(compiled.params).toContain(JSON.stringify(bingKeys));
  });

  it("handles empty bingKeys = [] and huge bingKeys arrays with 1 single JSONB bind param", async () => {
    await queryCombinedInsightsBase(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      [],
    );
    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.params).toContain("[]");

    queryState.captured.length = 0;
    const hugeKeys = Array.from({ length: 2500 }, (_, i) => `query ${i}`);
    await queryCombinedInsightsBase(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      hugeKeys,
    );
    // Still 1 single DB round-trip (no 1,000-key chunking loop) and constant bind param count!
    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.params).toHaveLength(5);
    expect(queryState.captured[0]!.params[3]).toBe(JSON.stringify(hugeKeys));
  });

  it("partitions bucket, chance_sum, and overlap rows with numeric coercion", async () => {
    queryState.rows = [
      {
        kind: "bucket",
        bucket: "top3",
        queries: "5",
        clicks: "200",
        impressions: "2000",
        total: null,
        count: null,
        query: null,
        position: null,
      },
      {
        kind: "chance_sum",
        bucket: "top3",
        queries: null,
        clicks: null,
        impressions: null,
        total: "0.45",
        count: "3",
        query: null,
        position: null,
      },
      {
        kind: "overlap",
        bucket: null,
        queries: null,
        clicks: "15",
        impressions: "300",
        total: null,
        count: null,
        query: "SEO Audit",
        position: "2.2",
      },
    ];

    const result = await queryCombinedInsightsBase(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      ["seo audit"],
      BRAND_SCOPE,
    );

    expect(result).toEqual({
      buckets: [{ bucket: "top3", queries: 5, clicks: 200, impressions: 2000 }],
      chanceSums: [{ bucket: "top3", total: 0.45, count: 3 }],
      overlap: [
        { query: "SEO Audit", clicks: 15, impressions: 300, position: 2.2 },
      ],
    });
  });
});

describe("query-insights.repo chanceRowsBelowMean", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("short-circuits without querying when propertyIds is empty or limit <= 0", async () => {
    expect(
      await chanceRowsBelowMean(
        [],
        "2026-04-01",
        "2026-06-30",
        "all",
        ["seo"],
        { top3: 0.1, top4to10: 0.04 },
        25,
      ),
    ).toEqual([]);
    expect(
      await chanceRowsBelowMean(
        [1],
        "2026-04-01",
        "2026-06-30",
        "all",
        ["seo"],
        { top3: 0.1, top4to10: 0.04 },
        0,
      ),
    ).toEqual([]);
    expect(queryState.captured).toHaveLength(0);
  });

  it("uses jsonb_array_elements_text + LEFT JOIN ... WHERE bk.key IS NULL and deterministic ORDER BY", async () => {
    const excludeKeys = Array.from({ length: 1500 }, (_, i) => `bing ${i}`);
    queryState.rows = [
      {
        query: "google only query",
        clicks: "2",
        impressions: "800",
        position: "5.5",
      },
    ];

    const result = await chanceRowsBelowMean(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      excludeKeys,
      { top3: 0.12, top4to10: null },
      25,
    );

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    const sqlText = normalizeSql(compiled.sql);

    expect(sqlText).toContain("WITH totals AS (");
    expect(sqlText.match(/FROM "gsc_daily_query"/g)).toHaveLength(1);
    expect(sqlText).toContain(
      "bing_keys AS ( SELECT DISTINCT val AS key FROM jsonb_array_elements_text($4::jsonb) AS t(val) )",
    );
    expect(sqlText).toContain("LEFT JOIN bing_keys bk ON bk.key =");
    expect(sqlText).toContain("WHERE bk.key IS NULL");
    expect(sqlText).toContain(
      'ORDER BY impressions DESC, query COLLATE "C" ASC LIMIT',
    );
    expect(sqlText).not.toContain("::text[]");
    expect(sqlText).not.toContain("unnest(");
    expect(sqlText).not.toContain("NOT IN");

    // 1 JSONB param for all 1500 keys + null mean coalesced to -1
    expect(compiled.params).toContain(JSON.stringify(excludeKeys));
    expect(compiled.params).toContain(0.12);
    expect(compiled.params).toContain(-1);
    expect(compiled.params.at(-1)).toBe(25);

    expect(result).toEqual([
      {
        query: "google only query",
        clicks: 2,
        impressions: 800,
        position: 5.5,
      },
    ]);
  });

  it("handles empty excludeKeys = [] cleanly", async () => {
    await chanceRowsBelowMean(
      [10],
      "2026-04-01",
      "2026-06-30",
      "all",
      [],
      { top3: 0.1, top4to10: 0.05 },
      25,
      BRAND_SCOPE,
    );

    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.params).toContain("[]");
    expect(queryState.captured[0]!.params).toContain("rankheld");
  });
});
