import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  strikingDistanceQueries,
  weightedPositionsForQueries,
} from "#server/repositories/query-insights.repo";

const execute = vi.hoisted(() => vi.fn());

vi.mock("#server/db", () => ({ db: { execute } }));

const dialect = new PgDialect();

const BAND = {
  minPosition: 5,
  maxPosition: 20,
  minImpressions: 10,
  limit: 100,
};

/** Renders the statement the repository handed to `db.execute`. */
const lastStatement = () => {
  const call = execute.mock.calls.at(-1);
  expect(call, "db.execute was not called").toBeDefined();
  const { sql, params } = dialect.sqlToQuery(call![0] as SQL);

  return { sql: sql.replace(/\s+/g, " ").trim(), params };
};

beforeEach(() => {
  execute.mockReset();
  execute.mockResolvedValue([]);
});

describe("strikingDistanceQueries", () => {
  it("does not query without a property", async () => {
    expect(
      await strikingDistanceQueries(
        [],
        "2026-10-01",
        "2026-10-28",
        "all",
        BAND,
      ),
    ).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("binds the band, the impression floor and the limit as parameters", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { params } = lastStatement();

    expect(params).toEqual([7, "2026-10-01", "2026-10-28", 5, 20, 10, 100]);
  });

  it("weights the position by impressions and never averages the daily positions", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { sql } = lastStatement();

    expect(sql).toContain("GREATEST(");
    expect(sql).toMatch(/SUM\("gsc_daily_query"\."position" \* GREATEST/);
    expect(sql).not.toMatch(/AVG\(/i);
  });

  it("derives the CTR-relevant sums, not a mean of daily rates", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { sql } = lastStatement();

    expect(sql).toContain('SUM("gsc_daily_query"."clicks")');
    expect(sql).toContain('SUM("gsc_daily_query"."impressions")');
    expect(sql).not.toContain('"ctr"');
  });

  it("applies the band and the impression floor after the aggregation, not to the daily rows", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { sql } = lastStatement();
    const [inner, outer] = sql.split("GROUP BY");

    // Everything up to GROUP BY filters daily rows: it may name property and
    // date, but not the position band or the impression floor.
    expect(inner).not.toMatch(/position" >=|position >=|position <=/);
    expect(outer).toMatch(
      /WHERE position >= \$\d+ AND position <= \$\d+ AND impressions >= \$\d+/,
    );
  });

  it("orders by impressions with a stable tiebreak and counts the matches before the limit", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { sql } = lastStatement();

    expect(sql).toContain("ORDER BY impressions DESC, query ASC");
    expect(sql).toMatch(/LIMIT \$\d+$/);
    expect(sql).toContain('COUNT(*) OVER()::int AS "totalMatches"');
  });

  it("reads gsc_daily_query without a country filter", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "all", BAND);

    const { sql } = lastStatement();

    expect(sql).toContain('FROM "gsc_daily_query"');
    expect(sql).not.toContain("gsc_daily_query_country");
  });

  it("switches to the country table, and filters on the country, only when a country is chosen", async () => {
    await strikingDistanceQueries([7], "2026-10-01", "2026-10-28", "deu", BAND);

    const { sql, params } = lastStatement();

    expect(sql).toContain('FROM "gsc_daily_query_country"');
    expect(sql).toContain('"gsc_daily_query_country"."country" =');
    expect(params).toContain("deu");
  });

  it("returns the rows the database produced", async () => {
    const rows = [
      {
        query: "alpha",
        clicks: 3,
        impressions: 120,
        position: 8.2,
        totalMatches: 1,
      },
    ];
    execute.mockResolvedValue(rows);

    expect(
      await strikingDistanceQueries(
        [7],
        "2026-10-01",
        "2026-10-28",
        "all",
        BAND,
      ),
    ).toEqual(rows);
  });
});

describe("weightedPositionsForQueries", () => {
  it("does not query for an empty list of queries or properties", async () => {
    expect(
      await weightedPositionsForQueries(
        [7],
        "2026-09-03",
        "2026-09-30",
        "all",
        [],
      ),
    ).toEqual([]);
    expect(
      await weightedPositionsForQueries([], "2026-09-03", "2026-09-30", "all", [
        "a",
      ]),
    ).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("uses the same weighted rollup, restricted to the given query texts", async () => {
    await weightedPositionsForQueries([7], "2026-09-03", "2026-09-30", "all", [
      "alpha",
      "beta",
    ]);

    const { sql, params } = lastStatement();

    expect(sql).toMatch(/SUM\("gsc_daily_query"\."position" \* GREATEST/);
    expect(sql).not.toMatch(/AVG\(/i);
    expect(sql).toMatch(/"gsc_daily_query"."query" in \(/i);
    expect(params).toEqual([7, "2026-09-03", "2026-09-30", "alpha", "beta"]);
  });
});
