/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryBuilder } from "drizzle-orm/pg-core";

type CapturedQuery = { sql: string; params: unknown[] };

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  inFlight: 0,
  maxInFlight: 0,
}));

vi.mock("#server/db", () => {
  const qb = new QueryBuilder();

  const attachExecute = <T extends { toSQL: () => CapturedQuery }>(
    query: T,
  ): T & { execute: () => Promise<unknown[]> } => {
    const wrapped = query as T & { execute: () => Promise<unknown[]> };
    wrapped.execute = async () => {
      queryState.inFlight += 1;
      queryState.maxInFlight = Math.max(
        queryState.maxInFlight,
        queryState.inFlight,
      );
      queryState.captured.push(query.toSQL());
      await Promise.resolve();
      queryState.inFlight -= 1;
      return [
        { rowsSynced: 10, firstDate: "2026-06-01", lastDate: "2026-06-25" },
      ];
    };
    return wrapped;
  };

  const wrapSelectBuilder = <T extends { from: (...args: never[]) => unknown }>(
    builder: T,
  ): T => {
    const originalFrom = builder.from.bind(builder);
    builder.from = ((...args: never[]) =>
      attachExecute(
        originalFrom(...args) as { toSQL: () => CapturedQuery },
      )) as T["from"];
    return builder;
  };

  return {
    db: {
      select: ((...args: Parameters<typeof qb.select>) =>
        wrapSelectBuilder(qb.select(...args))) as typeof qb.select,
    },
  };
});

import { backfillCoverageByProperty } from "#server/repositories/gsc-sync.repo";

describe("gsc-sync.repo backfillCoverageByProperty", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.inFlight = 0;
    queryState.maxInFlight = 0;
  });

  it("keeps the 7 hypertable scans strictly sequential (max concurrency = 1) and preserves exact GSC_LEVEL_TABLES order", async () => {
    const levels = await backfillCoverageByProperty(42);

    expect(queryState.captured).toHaveLength(7);
    expect(queryState.maxInFlight).toBe(1);
    expect(levels.map((l) => l.level)).toEqual([
      "daily",
      "daily_query",
      "daily_page",
      "daily_query_page",
      "daily_country",
      "daily_query_country",
      "daily_page_country",
    ]);
    expect(queryState.captured.map((q) => q.params)).toEqual([
      [42],
      [42],
      [42],
      [42],
      [42],
      [42],
      [42],
    ]);
  });
});
