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

import { topWinnersAndLosersByDateRange as topQueryWinnersAndLosersByDateRange } from "#server/repositories/gsc-daily-query.repo";
import { topWinnersAndLosersByDateRange as topPageWinnersAndLosersByDateRange } from "#server/repositories/gsc-daily-page.repo";

function normalizeSql(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

describe("gsc-daily-query.repo topWinnersAndLosersByDateRange", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("short-circuits without querying when propertyIds is empty or limit <= 0", async () => {
    expect(
      await topQueryWinnersAndLosersByDateRange([], "2026-07-01", "2026-07-31"),
    ).toEqual({ winners: [], losers: [] });
    expect(
      await topQueryWinnersAndLosersByDateRange(
        [1],
        "2026-07-01",
        "2026-07-31",
        0,
      ),
    ).toEqual({ winners: [], losers: [] });
    expect(
      await topQueryWinnersAndLosersByDateRange(
        [1],
        "2026-07-01",
        "2026-07-31",
        -5,
      ),
    ).toEqual({ winners: [], losers: [] });
    expect(queryState.captured).toHaveLength(0);
  });

  it("emits a single CTE + UNION ALL query with double precision casts and asymmetric winner/loser filters", async () => {
    await topQueryWinnersAndLosersByDateRange(
      [11, 22],
      "2026-07-01",
      "2026-07-31",
    );

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    const sqlText = normalizeSql(compiled.sql);

    expect(sqlText).toContain("WITH agg AS (");
    expect(sqlText).toContain('FROM "gsc_daily_query"');
    expect(sqlText).toContain(
      '"gsc_daily_query"."project_gsc_property_id" in ($1, $2)',
    );
    expect(sqlText).toContain('"gsc_daily_query"."date" >= $3');
    expect(sqlText).toContain('"gsc_daily_query"."date" <= $4');
    expect(sqlText).toContain('GROUP BY "gsc_daily_query"."query"');

    // Explicit real -> double precision casts for float64 parity with JS accumulation
    expect(sqlText).toContain(
      'AVG("gsc_daily_query"."ctr"::double precision) AS ctr',
    );
    expect(sqlText).toContain(
      'AVG("gsc_daily_query"."position"::double precision) AS position',
    );
    expect(sqlText).toContain('SUM("gsc_daily_query"."clicks") AS clicks');
    expect(sqlText).toContain(
      'SUM("gsc_daily_query"."impressions") AS impressions',
    );

    const [winnerBranch, loserBranch] = sqlText.split("UNION ALL");
    expect(winnerBranch).toBeDefined();
    expect(loserBranch).toBeDefined();

    // Winners: NO impressions > 0 filter
    expect(winnerBranch).toContain(
      "SELECT 'winner' AS kind, query, clicks, impressions, ctr, position FROM agg",
    );
    expect(winnerBranch).not.toContain("impressions > 0");
    expect(winnerBranch).toContain(
      "ORDER BY clicks DESC, impressions DESC, query ASC LIMIT $5",
    );

    // Losers: MUST filter impressions > 0 and COALESCE(position, 0) DESC
    expect(loserBranch).toContain(
      "SELECT 'loser' AS kind, query, clicks, impressions, ctr, position FROM agg WHERE impressions > 0",
    );
    expect(loserBranch).toContain(
      "ORDER BY COALESCE(position, 0) DESC, impressions DESC, query ASC LIMIT $6",
    );

    expect(compiled.params).toEqual([
      11,
      22,
      "2026-07-01",
      "2026-07-31",
      10,
      10,
    ]);
  });

  it("coerces stringified bigint/float8 values and partitions winners and losers in order", async () => {
    queryState.rows = [
      {
        kind: "winner",
        query: "seo audit",
        clicks: "420",
        impressions: "12000",
        ctr: "0.035",
        position: "2.5",
      },
      {
        kind: "winner",
        query: "zero imp query",
        clicks: "0",
        impressions: "0",
        ctr: null,
        position: null,
      },
      {
        kind: "loser",
        query: "buried query",
        clicks: "1",
        impressions: "900",
        ctr: "0.0011111111111111111",
        position: "74.25",
      },
      {
        kind: "loser",
        query: "null position query",
        clicks: "0",
        impressions: "50",
        ctr: "0",
        position: null,
      },
    ];

    const result = await topQueryWinnersAndLosersByDateRange(
      [7],
      "2026-07-01",
      "2026-07-15",
      5,
    );

    expect(queryState.captured[0]!.params).toEqual([
      7,
      "2026-07-01",
      "2026-07-15",
      5,
      5,
    ]);
    expect(result).toEqual({
      winners: [
        {
          query: "seo audit",
          clicks: 420,
          impressions: 12000,
          ctr: 0.035,
          position: 2.5,
        },
        {
          query: "zero imp query",
          clicks: 0,
          impressions: 0,
          ctr: 0,
          position: null,
        },
      ],
      losers: [
        {
          query: "buried query",
          clicks: 1,
          impressions: 900,
          ctr: 0.0011111111111111111,
          position: 74.25,
        },
        {
          query: "null position query",
          clicks: 0,
          impressions: 50,
          ctr: 0,
          position: null,
        },
      ],
    });
    expect(typeof result.winners[0]!.clicks).toBe("number");
    expect(typeof result.winners[0]!.impressions).toBe("number");
    expect(typeof result.winners[0]!.ctr).toBe("number");
    expect(typeof result.winners[0]!.position).toBe("number");
  });
});

describe("gsc-daily-page.repo topWinnersAndLosersByDateRange", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("short-circuits without querying when propertyIds is empty or limit <= 0", async () => {
    expect(
      await topPageWinnersAndLosersByDateRange([], "2026-07-01", "2026-07-31"),
    ).toEqual({ winners: [], losers: [] });
    expect(
      await topPageWinnersAndLosersByDateRange(
        [1],
        "2026-07-01",
        "2026-07-31",
        0,
      ),
    ).toEqual({ winners: [], losers: [] });
    expect(queryState.captured).toHaveLength(0);
  });

  it("emits a single CTE + UNION ALL query on gsc_daily_page with double precision casts and asymmetric winner/loser filters", async () => {
    await topPageWinnersAndLosersByDateRange(
      [33],
      "2026-07-01",
      "2026-07-31",
      10,
    );

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    const sqlText = normalizeSql(compiled.sql);

    expect(sqlText).toContain("WITH agg AS (");
    expect(sqlText).toContain('FROM "gsc_daily_page"');
    expect(sqlText).toContain(
      '"gsc_daily_page"."project_gsc_property_id" in ($1)',
    );
    expect(sqlText).toContain('"gsc_daily_page"."date" >= $2');
    expect(sqlText).toContain('"gsc_daily_page"."date" <= $3');
    expect(sqlText).toContain('GROUP BY "gsc_daily_page"."page_url"');

    // Explicit real -> double precision casts for float64 parity
    expect(sqlText).toContain(
      'AVG("gsc_daily_page"."ctr"::double precision) AS ctr',
    );
    expect(sqlText).toContain(
      'AVG("gsc_daily_page"."position"::double precision) AS position',
    );

    const [winnerBranch, loserBranch] = sqlText.split("UNION ALL");
    expect(winnerBranch).toBeDefined();
    expect(loserBranch).toBeDefined();

    // Winners: NO impressions > 0 filter
    expect(winnerBranch).toContain(
      `SELECT 'winner' AS kind, page_url AS "pageUrl", clicks, impressions, ctr, position FROM agg`,
    );
    expect(winnerBranch).not.toContain("impressions > 0");
    expect(winnerBranch).toContain(
      "ORDER BY clicks DESC, impressions DESC, page_url ASC LIMIT $4",
    );

    // Losers: MUST filter impressions > 0 and COALESCE(position, 0) DESC
    expect(loserBranch).toContain(
      `SELECT 'loser' AS kind, page_url AS "pageUrl", clicks, impressions, ctr, position FROM agg WHERE impressions > 0`,
    );
    expect(loserBranch).toContain(
      "ORDER BY COALESCE(position, 0) DESC, impressions DESC, page_url ASC LIMIT $5",
    );

    expect(compiled.params).toEqual([33, "2026-07-01", "2026-07-31", 10, 10]);
  });

  it("coerces stringified bigint/float8 values and partitions winners and losers in order", async () => {
    queryState.rows = [
      {
        kind: "winner",
        pageUrl: "https://example.com/blog/guide",
        clicks: "950",
        impressions: "25000",
        ctr: "0.038",
        position: "1.8",
      },
      {
        kind: "loser",
        pageUrl: "https://example.com/old-post",
        clicks: "0",
        impressions: "400",
        ctr: "0",
        position: "61.5",
      },
      {
        kind: "loser",
        pageUrl: "https://example.com/no-pos",
        clicks: "0",
        impressions: "12",
        ctr: null,
        position: null,
      },
    ];

    const result = await topPageWinnersAndLosersByDateRange(
      [33],
      "2026-07-01",
      "2026-07-31",
    );

    expect(result).toEqual({
      winners: [
        {
          pageUrl: "https://example.com/blog/guide",
          clicks: 950,
          impressions: 25000,
          ctr: 0.038,
          position: 1.8,
        },
      ],
      losers: [
        {
          pageUrl: "https://example.com/old-post",
          clicks: 0,
          impressions: 400,
          ctr: 0,
          position: 61.5,
        },
        {
          pageUrl: "https://example.com/no-pos",
          clicks: 0,
          impressions: 12,
          ctr: 0,
          position: null,
        },
      ],
    });
    expect(typeof result.winners[0]!.clicks).toBe("number");
    expect(typeof result.losers[0]!.position).toBe("number");
  });
});
