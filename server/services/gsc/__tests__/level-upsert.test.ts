/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscLevel } from "~~/shared/types/gsc";

const repoMocks = vi.hoisted(() => ({
  upsertDailyRows: vi.fn(async () => undefined),
  upsertDailyCountryRows: vi.fn(async () => undefined),
  upsertDailyPageRows: vi.fn(async () => undefined),
  upsertDailyPageCountryRows: vi.fn(async () => undefined),
  upsertDailyQueryRows: vi.fn(async () => undefined),
  upsertDailyQueryCountryRows: vi.fn(async () => undefined),
  upsertDailyQueryPageRows: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  upsertDailyRows: repoMocks.upsertDailyRows,
  upsertDailyCountryRows: repoMocks.upsertDailyCountryRows,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  upsertDailyPageRows: repoMocks.upsertDailyPageRows,
  upsertDailyPageCountryRows: repoMocks.upsertDailyPageCountryRows,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  upsertDailyQueryRows: repoMocks.upsertDailyQueryRows,
  upsertDailyQueryCountryRows: repoMocks.upsertDailyQueryCountryRows,
  upsertDailyQueryPageRows: repoMocks.upsertDailyQueryPageRows,
}));

import {
  chunkRowsForInsert,
  parametersPerRowForLevel,
  POSTGRES_INSERT_PARAMETER_BUDGET,
  upsertGscLevelRows,
  type GscApiRow,
} from "#server/services/gsc/level-upsert";

const POSTGRES_MAX_BIND_PARAMS = 65_534;
const FULL_GSC_PAGE_SIZE = 25_000;

const ALL_LEVELS: GscLevel[] = [
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
];

function mockForLevel(level: GscLevel) {
  switch (level) {
    case "daily":
      return repoMocks.upsertDailyRows;
    case "daily_query":
      return repoMocks.upsertDailyQueryRows;
    case "daily_page":
      return repoMocks.upsertDailyPageRows;
    case "daily_query_page":
      return repoMocks.upsertDailyQueryPageRows;
    case "daily_country":
      return repoMocks.upsertDailyCountryRows;
    case "daily_query_country":
      return repoMocks.upsertDailyQueryCountryRows;
    case "daily_page_country":
      return repoMocks.upsertDailyPageCountryRows;
  }
}

function makeApiRows(level: GscLevel, count: number): GscApiRow[] {
  const rows: GscApiRow[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const date = `2026-07-${String((i % 28) + 1).padStart(2, "0")}`;
    let keys: string[];
    switch (level) {
      case "daily":
        keys = [date];
        break;
      case "daily_query":
        keys = [date, `query-${i}`];
        break;
      case "daily_page":
        keys = [date, `https://example.com/page-${i}`];
        break;
      case "daily_query_page":
        keys = [date, `query-${i}`, `https://example.com/page-${i}`];
        break;
      case "daily_country":
        keys = [date, `c${String(i).padStart(2, "0")}`];
        break;
      case "daily_query_country":
        keys = [date, `query-${i}`, "deu"];
        break;
      case "daily_page_country":
        keys = [date, `https://example.com/page-${i}`, "deu"];
        break;
    }
    rows[i] = {
      keys,
      clicks: (i % 10) + 1,
      impressions: (i % 100) + 10,
      ctr: 0.1,
      position: 5.5,
    };
  }
  return rows;
}

function uniqueKeyForRow(level: GscLevel, row: Record<string, unknown>): string {
  switch (level) {
    case "daily":
      return `${row.projectGscPropertyId}|${row.date}`;
    case "daily_query":
      return `${row.projectGscPropertyId}|${row.date}|${row.query}`;
    case "daily_page":
      return `${row.projectGscPropertyId}|${row.date}|${row.pageUrl}`;
    case "daily_query_page":
      return `${row.projectGscPropertyId}|${row.date}|${row.query}|${row.pageUrl}`;
    case "daily_country":
      return `${row.projectGscPropertyId}|${row.date}|${row.country}`;
    case "daily_query_country":
      return `${row.projectGscPropertyId}|${row.date}|${row.query}|${row.country}`;
    case "daily_page_country":
      return `${row.projectGscPropertyId}|${row.date}|${row.pageUrl}|${row.country}`;
  }
}

describe("chunkRowsForInsert", () => {
  it("throws when parametersPerRow is less than 1", () => {
    expect(() => chunkRowsForInsert([1, 2], 0)).toThrow(
      "parametersPerRow must be greater than 0",
    );
  });

  it("returns empty array for empty input", () => {
    expect(chunkRowsForInsert([], 9)).toEqual([]);
  });
});

describe("upsertGscLevelRows", () => {
  beforeEach(() => {
    for (const fn of Object.values(repoMocks)) {
      fn.mockReset();
      fn.mockResolvedValue(undefined);
    }
  });

  it.each(ALL_LEVELS)(
    "chunks a full 25,000-row page for %s under Postgres's 65,534 bind-parameter limit",
    async (level) => {
      const rows = makeApiRows(level, FULL_GSC_PAGE_SIZE);
      const paramsPerRow = parametersPerRowForLevel(level);
      const repoFn = mockForLevel(level);

      await upsertGscLevelRows(level, 42, rows);

      expect(repoFn).toHaveBeenCalled();
      expect(repoFn.mock.calls.length).toBeGreaterThan(1);

      let totalUpserted = 0;
      for (const [chunk] of repoFn.mock.calls as unknown as [
        Array<Record<string, unknown>>,
      ][]) {
        const bindParams = chunk.length * paramsPerRow;
        expect(bindParams).toBeLessThanOrEqual(
          POSTGRES_INSERT_PARAMETER_BUDGET,
        );
        expect(bindParams).toBeLessThanOrEqual(POSTGRES_MAX_BIND_PARAMS);
        totalUpserted += chunk.length;
      }

      expect(totalUpserted).toBe(FULL_GSC_PAGE_SIZE);
    },
  );

  it.each(ALL_LEVELS)(
    "is idempotent when re-running a 25,000-row page for %s (every row stored once, sums unchanged)",
    async (level) => {
      const rows = makeApiRows(level, FULL_GSC_PAGE_SIZE);
      const repoFn = mockForLevel(level);
      const table = new Map<string, Record<string, unknown>>();

      // Simulate Postgres ON CONFLICT DO UPDATE by unique key
      repoFn.mockImplementation(
        async (chunk: Array<Record<string, unknown>>) => {
          for (const row of chunk) {
            table.set(uniqueKeyForRow(level, row), row);
          }
        },
      );

      await upsertGscLevelRows(level, 7, rows);
      const countAfterFirst = table.size;
      const clicksAfterFirst = [...table.values()].reduce(
        (sum, r) => sum + Number(r.clicks),
        0,
      );
      const impressionsAfterFirst = [...table.values()].reduce(
        (sum, r) => sum + Number(r.impressions),
        0,
      );

      // Re-run with the exact same page
      await upsertGscLevelRows(level, 7, rows);
      const countAfterSecond = table.size;
      const clicksAfterSecond = [...table.values()].reduce(
        (sum, r) => sum + Number(r.clicks),
        0,
      );
      const impressionsAfterSecond = [...table.values()].reduce(
        (sum, r) => sum + Number(r.impressions),
        0,
      );

      expect(countAfterSecond).toBe(countAfterFirst);
      expect(clicksAfterSecond).toBe(clicksAfterFirst);
      expect(impressionsAfterSecond).toBe(impressionsAfterFirst);
    },
  );

  it("stops and propagates errors if any chunk fails", async () => {
    const rows = makeApiRows("daily_query_page", FULL_GSC_PAGE_SIZE);
    repoMocks.upsertDailyQueryPageRows
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("chunk 2 failed"));

    await expect(
      upsertGscLevelRows("daily_query_page", 42, rows),
    ).rejects.toThrow("chunk 2 failed");

    expect(repoMocks.upsertDailyQueryPageRows).toHaveBeenCalledTimes(2);
  });

  it("does nothing for empty rows", async () => {
    await upsertGscLevelRows("daily_query_page", 42, []);
    expect(repoMocks.upsertDailyQueryPageRows).not.toHaveBeenCalled();
  });
});
