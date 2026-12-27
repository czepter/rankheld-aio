/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const dbMock = vi.hoisted(() => {
  const capturedWhere: Array<SQL | undefined> = [];
  const offset = vi.fn(async () => []);
  const limit = vi.fn(() => {
    const result = Promise.resolve([]) as Promise<unknown[]> & {
      offset: typeof offset;
    };
    result.offset = offset;
    return result;
  });
  const orderBy = vi.fn(() => ({ limit }));
  const where = vi.fn((predicate: SQL | undefined) => {
    capturedWhere.push(predicate);
    return { orderBy };
  });
  const from = vi.fn(() => ({ where, orderBy }));
  const select = vi.fn(() => ({ from }));
  return { select, from, where, orderBy, limit, offset, capturedWhere };
});

vi.mock("#server/db", () => ({
  db: {
    select: dbMock.select,
  },
}));

import {
  expandWorkerTaskEventStatuses,
  findLatestFailureSince,
  listPaged,
} from "#server/repositories/worker-task-event.repo";

const dialect = new PgDialect();

describe("worker-task-event.repo status filtering (RANKH-191)", () => {
  beforeEach(() => {
    dbMock.select.mockClear();
    dbMock.from.mockClear();
    dbMock.where.mockClear();
    dbMock.orderBy.mockClear();
    dbMock.limit.mockClear();
    dbMock.offset.mockClear();
    dbMock.capturedWhere.length = 0;
  });

  it("expands canonical success/failure statuses to include legacy completed/failed rows", () => {
    expect(expandWorkerTaskEventStatuses("success")).toEqual([
      "success",
      "completed",
    ]);
    expect(expandWorkerTaskEventStatuses("failure")).toEqual([
      "failure",
      "failed",
    ]);
    expect(expandWorkerTaskEventStatuses("running")).toEqual(["running"]);
    expect(expandWorkerTaskEventStatuses("pending")).toEqual(["pending"]);
  });

  it('listPaged matches both "success" and legacy "completed" rows when filtering by status="success"', async () => {
    await listPaged({ status: "success" }, 1, 20);

    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.sql).toContain("in ($1, $2)");
    expect(compiled.params).toEqual(["success", "completed"]);
  });

  it('listPaged matches both "failure" and legacy "failed" rows when filtering by status="failure"', async () => {
    await listPaged({ status: "failure" }, 1, 20);

    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.sql).toContain("in ($1, $2)");
    expect(compiled.params).toEqual(["failure", "failed"]);
  });

  it('listPaged uses exact equality for non-aliased statuses like "running"', async () => {
    await listPaged({ status: "running" }, 1, 20);

    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.params).toEqual(["running"]);
  });

  it('findLatestFailureSince matches both "failure" and legacy "failed" rows', async () => {
    const since = new Date("2026-07-01T00:00:00.000Z");
    await findLatestFailureSince(["daily-onpage-rollup"], since);

    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.params).toContain("failure");
    expect(compiled.params).toContain("failed");
  });
});
