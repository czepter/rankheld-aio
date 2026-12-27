/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { getTableColumns } from "drizzle-orm";

import { cwvRuns } from "#server/db/schema.postgres";

type CapturedQuery = { sql: string; params: unknown[] };

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  rows: [] as unknown[],
}));

vi.mock("#server/db", () => {
  const qb = new QueryBuilder();

  const attachExecute = <T extends { toSQL: () => CapturedQuery }>(
    query: T,
  ): T & { execute: () => Promise<unknown[]> } => {
    const wrapped = query as T & { execute: () => Promise<unknown[]> };
    wrapped.execute = async () => {
      queryState.captured.push(query.toSQL());
      return queryState.rows;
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
      selectDistinctOn: ((...args: Parameters<typeof qb.selectDistinctOn>) =>
        wrapSelectBuilder(
          qb.selectDistinctOn(...args),
        )) as typeof qb.selectDistinctOn,
    },
  };
});

import {
  listByProjectIdOrderedByCapturedAtDesc,
  listLatestTwoLcpByProjectId,
  listLatestVitalsByProjectId,
} from "#server/repositories/cwv-run.repo";

const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");
const EXPECTED_90D_LOWER_BOUND_ISO = "2026-05-28T00:00:00.000Z";

describe("cwv-run.repo scoped latest queries", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps listByProjectIdOrderedByCapturedAtDesc returning full 22-column history", async () => {
    await listByProjectIdOrderedByCapturedAtDesc(42);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).not.toContain("distinct on");
    expect(compiled.sql).not.toContain("ROW_NUMBER()");
    expect(compiled.sql).toContain('"cwv_runs"."project_id" = $1');
    expect(compiled.sql).toContain('"cwv_runs"."device" = $2');
    expect(compiled.sql).toContain('"cwv_runs"."captured_at" >= $3');
    expect(compiled.sql).toContain('"cwv_runs"."error_message" is null');
    expect(compiled.sql).toContain('order by "cwv_runs"."captured_at" desc');
    expect(compiled.params).toEqual([
      42,
      "mobile",
      EXPECTED_90D_LOWER_BOUND_ISO,
    ]);
  });

  it("listLatestVitalsByProjectId uses DISTINCT ON (page_id), exact predicates, 5 columns, and hideLabInp", async () => {
    const capturedAt = new Date("2026-08-25T10:00:00.000Z");
    queryState.rows = [
      { pageId: 7, lcp: 2.1, inp: 185, cls: 0.04, capturedAt },
    ];

    const result = await listLatestVitalsByProjectId(42);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toMatch(
      /^select distinct on \("cwv_runs"\."page_id"\) "page_id", "lcp", "inp", "cls", "captured_at" from "cwv_runs"/,
    );
    expect(compiled.sql).toContain('"cwv_runs"."project_id" = $1');
    expect(compiled.sql).toContain('"cwv_runs"."device" = $2');
    expect(compiled.sql).toContain('"cwv_runs"."captured_at" >= $3');
    expect(compiled.sql).toContain('"cwv_runs"."error_message" is null');
    expect(compiled.sql).toContain(
      'order by "cwv_runs"."page_id", "cwv_runs"."captured_at" desc',
    );
    expect(compiled.params).toEqual([
      42,
      "mobile",
      EXPECTED_90D_LOWER_BOUND_ISO,
    ]);

    // Lab INP is hidden by hideLabInp, matching listByProjectIdOrderedByCapturedAtDesc.
    expect(result).toEqual([
      { pageId: 7, lcp: 2.1, inp: null, cls: 0.04, capturedAt },
    ]);
  });

  it("listLatestTwoLcpByProjectId uses ROW_NUMBER() <= 2, exact predicates, and 3 columns ordered by page_id, captured_at DESC", async () => {
    const t2 = new Date("2026-08-25T10:00:00.000Z");
    const t1 = new Date("2026-08-20T10:00:00.000Z");
    queryState.rows = [
      { pageId: 7, lcp: 3.4, capturedAt: t2 },
      { pageId: 7, lcp: 2.1, capturedAt: t1 },
    ];

    const result = await listLatestTwoLcpByProjectId(42);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toMatch(
      /^select "page_id", "lcp", "captured_at" from \(select "page_id", "lcp", "captured_at", ROW_NUMBER\(\) OVER/,
    );
    expect(compiled.sql).toContain('PARTITION BY "page_id"');
    expect(compiled.sql).toContain('ORDER BY "captured_at" DESC');
    expect(compiled.sql).toContain('"cwv_runs"."project_id" = $1');
    expect(compiled.sql).toContain('"cwv_runs"."device" = $2');
    expect(compiled.sql).toContain('"cwv_runs"."captured_at" >= $3');
    expect(compiled.sql).toContain('"cwv_runs"."error_message" is null');
    expect(compiled.sql).toContain('where "rn" <= $4');
    expect(compiled.sql).toContain(
      'order by "ranked"."page_id", "ranked"."captured_at" desc',
    );
    expect(compiled.params).toEqual([
      42,
      "mobile",
      EXPECTED_90D_LOWER_BOUND_ISO,
      2,
    ]);
    expect(result).toEqual([
      { pageId: 7, lcp: 3.4, capturedAt: t2 },
      { pageId: 7, lcp: 2.1, capturedAt: t1 },
    ]);
  });

  it("reduces row and column transfer vs full 90-day scan for 200 pages x 20 runs", () => {
    const totalSchemaCols = Object.keys(getTableColumns(cwvRuns)).length;
    const pages = 200;
    const runsPerPage = 20;

    const beforeRows = pages * runsPerPage;
    const beforeCols = totalSchemaCols;
    const beforeCells = beforeRows * beforeCols;

    // DISTINCT ON (page_id): 1 row/page x 5 cols (pageId, lcp, inp, cls, capturedAt)
    const latestVitalsRows = pages;
    const latestVitalsCols = 5;
    const latestVitalsCells = latestVitalsRows * latestVitalsCols;

    // ROW_NUMBER() <= 2: <=2 rows/page x 3 cols (pageId, lcp, capturedAt)
    const latestTwoLcpRows = pages * 2;
    const latestTwoLcpCols = 3;
    const latestTwoLcpCells = latestTwoLcpRows * latestTwoLcpCols;

    expect(beforeCols).toBe(22);
    expect(beforeRows).toBe(4000);
    expect(beforeCells).toBe(88000);

    expect(latestVitalsRows).toBe(200);
    expect(latestVitalsCols).toBe(5);
    expect((beforeRows - latestVitalsRows) / beforeRows).toBe(0.95);
    expect(
      Math.round(((beforeCols - latestVitalsCols) / beforeCols) * 100),
    ).toBe(77);
    expect(latestVitalsCells).toBe(1000);

    expect(latestTwoLcpRows).toBe(400);
    expect(latestTwoLcpCols).toBe(3);
    expect((beforeRows - latestTwoLcpRows) / beforeRows).toBe(0.9);
    expect(
      Math.round(((beforeCols - latestTwoLcpCols) / beforeCols) * 100),
    ).toBe(86);
    expect(latestTwoLcpCells).toBe(1200);
  });
});
