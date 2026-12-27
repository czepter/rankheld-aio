/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const dbMock = vi.hoisted(() => {
  const capturedWhere: Array<SQL | undefined> = [];
  const capturedSelect: unknown[] = [];
  let nextRows: unknown[] = [{ total: 0 }];

  const where = vi.fn((predicate: SQL | undefined) => {
    capturedWhere.push(predicate);
    return Promise.resolve(nextRows);
  });
  const from = vi.fn(() => ({ where }));
  const select = vi.fn((fields?: unknown) => {
    capturedSelect.push(fields);
    return { from };
  });

  return {
    select,
    from,
    where,
    capturedWhere,
    capturedSelect,
    setNextRows: (rows: unknown[]) => {
      nextRows = rows;
    },
  };
});

vi.mock("#server/db", () => ({
  db: {
    select: dbMock.select,
  },
}));

import { countOpen } from "#server/repositories/recommendation-card.repo";
import { countFixByProject } from "#server/repositories/recommendation-rule.repo";

const dialect = new PgDialect();

describe("recommendation count repository queries", () => {
  beforeEach(() => {
    dbMock.select.mockClear();
    dbMock.from.mockClear();
    dbMock.where.mockClear();
    dbMock.capturedWhere.length = 0;
    dbMock.capturedSelect.length = 0;
    dbMock.setNextRows([{ total: 0 }]);
  });

  it("countFixByProject filters by project_id and section <> 'tidy'", async () => {
    dbMock.setNextRows([{ total: 3 }]);

    const total = await countFixByProject(42);

    expect(total).toBe(3);
    expect(dbMock.select).toHaveBeenCalledTimes(1);
    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.sql).toContain('"recommendation_rules"."project_id" = $1');
    expect(compiled.sql).toContain('"recommendation_rules"."section" <> $2');
    expect(compiled.params).toEqual([42, "tidy"]);
  });

  it("countFixByProject returns 0 when the query yields no row", async () => {
    dbMock.setNextRows([]);

    expect(await countFixByProject(42)).toBe(0);
  });

  it("countOpen filters by project_id and state = 'open'", async () => {
    dbMock.setNextRows([{ total: 27 }]);

    const total = await countOpen(42);

    expect(total).toBe(27);
    expect(dbMock.select).toHaveBeenCalledTimes(1);
    const predicate = dbMock.capturedWhere[0];
    expect(predicate).toBeDefined();
    const compiled = dialect.sqlToQuery(predicate!);
    expect(compiled.sql).toContain('"recommendation_cards"."project_id" = $1');
    expect(compiled.sql).toContain('"recommendation_cards"."state" = $2');
    expect(compiled.params).toEqual([42, "open"]);
  });

  it("countOpen returns 0 when the query yields no row", async () => {
    dbMock.setNextRows([]);

    expect(await countOpen(42)).toBe(0);
  });
});
