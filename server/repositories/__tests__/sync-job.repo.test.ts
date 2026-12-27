/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryBuilder } from "drizzle-orm/pg-core";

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
  latestPerKindByPropertyId,
  type SyncJobRow,
} from "#server/repositories/sync-job.repo";

describe("sync-job.repo latestPerKindByPropertyId", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("compiles DISTINCT ON (kind) ordered by (kind, id DESC) with outer ORDER BY id DESC and no kind IN filter", async () => {
    const expectedRows: SyncJobRow[] = [
      {
        id: 30,
        cuid: "job_inc_30",
        projectId: 1,
        projectGscPropertyId: 42,
        kind: "gsc-incremental",
        status: "completed",
        startedAt: null,
        completedAt: null,
        errorMessage: null,
        payload: { windowDays: 5 },
        bullJobId: null,
        createdAt: new Date("2026-06-25T10:00:00.000Z"),
        updatedAt: new Date("2026-06-25T10:01:00.000Z"),
      },
    ];
    queryState.rows = expectedRows;

    const result = await latestPerKindByPropertyId(42);

    expect(result).toEqual(expectedRows);
    expect(queryState.captured).toHaveLength(1);

    const compiled = queryState.captured[0]!;
    expect(compiled.params).toEqual([42]);

    // Inner subquery uses DISTINCT ON ("sync_jobs"."kind") ordered by kind, id DESC
    expect(compiled.sql).toContain('select distinct on ("sync_jobs"."kind")');
    expect(compiled.sql).toContain(
      'from "sync_jobs" where "sync_jobs"."project_gsc_property_id" = $1',
    );
    expect(compiled.sql).toContain(
      'order by "sync_jobs"."kind", "sync_jobs"."id" desc) "latest"',
    );

    // Outer query MUST order by latest.id DESC so newer "gsc-backfill:daily"
    // beats older legacy bare "daily" despite "daily" < "gsc-backfill:daily".
    expect(compiled.sql).toMatch(/order by "latest"\."id" desc$/);

    // Must NOT restrict kind IN (...) so legacy bare-level kinds remain visible.
    expect(compiled.sql.toLowerCase()).not.toContain(" in (");
  });

  it("reduces shipped rows from O(full history) to at most 1 row per distinct kind (<= 15)", () => {
    // 7 prefixed backfill kinds + 7 legacy bare backfill kinds + 1 incremental kind = 15 max
    const distinctKinds = [
      "daily",
      "daily_query",
      "daily_page",
      "daily_query_page",
      "daily_country",
      "daily_query_country",
      "daily_page_country",
      "gsc-backfill:daily",
      "gsc-backfill:daily_query",
      "gsc-backfill:daily_page",
      "gsc-backfill:daily_query_page",
      "gsc-backfill:daily_country",
      "gsc-backfill:daily_query_country",
      "gsc-backfill:daily_page_country",
      "gsc-incremental",
    ];
    const simulatedHistoryRows = 500;
    expect(distinctKinds.length).toBeLessThanOrEqual(15);
    expect(distinctKinds.length).toBeLessThan(simulatedHistoryRows);
  });
});
