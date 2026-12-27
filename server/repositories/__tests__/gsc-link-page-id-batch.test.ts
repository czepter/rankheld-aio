/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const dbMock = vi.hoisted(() => {
  const capturedWhere: unknown[] = [];
  const capturedSet: unknown[] = [];
  const execute = vi.fn(async () => undefined);
  const where = vi.fn((predicate: unknown) => {
    capturedWhere.push(predicate);
    return { execute };
  });
  const set = vi.fn((values: unknown) => {
    capturedSet.push(values);
    return { where };
  });
  const update = vi.fn(() => ({ set }));
  return { update, set, where, execute, capturedWhere, capturedSet };
});

vi.mock("#server/db", () => ({
  db: {
    update: dbMock.update,
  },
}));

import {
  LINK_PAGE_ID_BATCH_SIZE,
  linkPageIdBatch as linkDailyPageBatch,
  linkPageIdCountryBatch,
} from "#server/repositories/gsc-daily-page.repo";
import { linkPageIdBatch as linkDailyQueryPageBatch } from "#server/repositories/gsc-daily-query.repo";

const POSTGRES_MAX_BIND_PARAMS = 65_534;
const dialect = new PgDialect();

function makeUrlMap(size: number): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < size; i++) {
    map.set(`https://example.com/page-${i}`, i + 1);
  }
  return map;
}

describe("chunked linkPageIdBatch helpers (RANKH-179)", () => {
  const window = { startDate: "2026-07-01", endDate: "2026-07-31" };

  beforeEach(() => {
    dbMock.update.mockClear();
    dbMock.set.mockClear();
    dbMock.where.mockClear();
    dbMock.execute.mockClear();
    dbMock.capturedWhere.length = 0;
    dbMock.capturedSet.length = 0;
  });

  const cases = [
    { name: "gscDailyPage.linkPageIdBatch", fn: linkDailyPageBatch },
    {
      name: "gscDailyPageCountry.linkPageIdCountryBatch",
      fn: linkPageIdCountryBatch,
    },
    { name: "gscDailyQueryPage.linkPageIdBatch", fn: linkDailyQueryPageBatch },
  ] as const;

  it.each(cases)("$name performs no UPDATE for an empty map", async ({ fn }) => {
    await fn(1, new Map(), window);
    expect(dbMock.update).not.toHaveBeenCalled();
  });

  it.each(cases)(
    "$name chunks 25,000 URLs into batches under Postgres's 65,534 bind-parameter limit",
    async ({ fn }) => {
      const totalUrls = 25_000;
      const expectedChunks = Math.ceil(totalUrls / LINK_PAGE_ID_BATCH_SIZE);

      await fn(42, makeUrlMap(totalUrls), window);

      expect(dbMock.update).toHaveBeenCalledTimes(expectedChunks);
      expect(dbMock.execute).toHaveBeenCalledTimes(expectedChunks);

      // Verify total bind parameters per UPDATE statement stay well below 65,534
      for (let i = 0; i < expectedChunks; i++) {
        const setObj = dbMock.capturedSet[i] as { pageId: SQL };
        const whereSql = dbMock.capturedWhere[i] as SQL;
        const setParams = dialect.sqlToQuery(setObj.pageId).params.length;
        const whereParams = dialect.sqlToQuery(whereSql).params.length;
        expect(setParams + whereParams).toBeLessThanOrEqual(
          POSTGRES_MAX_BIND_PARAMS,
        );
      }
    },
  );
});
