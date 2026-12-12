import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { strikingDistanceQueries } from "#server/repositories/query-insights.repo";

const execute = vi.hoisted(() => vi.fn());

vi.mock("#server/db", () => ({ db: { execute } }));

const dialect = new PgDialect();

const BAND = {
  minPosition: 5,
  maxPosition: 20,
  minImpressions: 10,
};

const WINDOW = { startDate: "2026-10-01", endDate: "2026-10-28" };
const PREVIOUS = { startDate: "2026-09-03", endDate: "2026-09-30" };

const read = (country = "all", propertyIds = [7]) =>
  strikingDistanceQueries(propertyIds, WINDOW, PREVIOUS, country, BAND);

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

/** The text of one CTE, up to the next one. */
const cte = (sql: string, name: string, next: string) =>
  sql.slice(sql.indexOf(`${name} AS (`), sql.indexOf(`${next} AS (`));

describe("strikingDistanceQueries", () => {
  it("does not query without a property", async () => {
    expect(await read("all", [])).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("is one statement for matches, comparison positions and best pages", async () => {
    await read();

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("binds the band, the impression floor and both windows, and no limit", async () => {
    await read();

    const { sql, params } = lastStatement();

    expect(params).toEqual([
      ...[7, "2026-10-01", "2026-10-28"],
      ...[5, 20, 10],
      ...[7, "2026-09-03", "2026-09-30"],
      ...[7, "2026-10-01", "2026-10-28"],
    ]);
    // The score ranks every match against all others.
    expect(sql).not.toContain("LIMIT");
  });

  it("weights the position by impressions and never averages the daily positions", async () => {
    await read();

    const { sql } = lastStatement();

    expect(sql).toMatch(/SUM\("gsc_daily_query"\."position" \* GREATEST/);
    expect(sql).not.toMatch(/AVG\(/i);
    expect(sql).toContain('SUM("gsc_daily_query"."clicks")');
    expect(sql).toContain('SUM("gsc_daily_query"."impressions")');
    expect(sql).not.toContain('"ctr"');
  });

  it("applies the band and the impression floor after the aggregation, not to the daily rows", async () => {
    await read();

    const { sql } = lastStatement();
    const [inner] = sql.split("GROUP BY");

    // Everything up to GROUP BY filters daily rows: it may name property and
    // date, but not the position band or the impression floor.
    expect(inner).not.toMatch(/position" >=|position >=|position <=/);
    expect(cte(sql, "matches", "previous")).toMatch(
      /WHERE position >= \$\d+ AND position <= \$\d+ AND impressions >= \$\d+/,
    );
  });

  it("reads the comparison window and the pages for the matched queries only", async () => {
    await read();

    const { sql } = lastStatement();

    expect(cte(sql, "previous", "per_page")).toContain(
      '"gsc_daily_query"."query" IN (SELECT query FROM matches)',
    );
    expect(cte(sql, "per_page", "best")).toContain(
      '"gsc_daily_query_page"."query" IN (SELECT query FROM matches)',
    );
  });

  it("picks the best page by impressions, then clicks, then the smaller URL", async () => {
    await read();

    const { sql } = lastStatement();

    expect(sql).toContain(
      'ORDER BY query, impressions DESC, clicks DESC, page_url COLLATE "C"',
    );
  });

  it("reads gsc_daily_query without a country filter", async () => {
    await read();

    expect(lastStatement().sql).not.toContain("gsc_daily_query_country");
  });

  it("switches both windows to the country table when a country is chosen, the pages not", async () => {
    await read("deu");

    const { sql, params } = lastStatement();

    expect(params.filter((param) => param === "deu")).toHaveLength(2);
    expect(sql).toContain('FROM "gsc_daily_query_country"');
    expect(cte(sql, "per_page", "best")).not.toContain("country");
  });

  it("returns the rows the database produced", async () => {
    const rows = [{ query: "alpha", clicks: 3, impressions: 120 }];
    execute.mockResolvedValue(rows);

    expect(await read()).toEqual(rows);
  });
});
