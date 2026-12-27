import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  dailyAggregateByDateRangeChunked,
  isPostgresOutOfMemoryError,
  type DailyAggregateRow,
} from "#server/repositories/gsc-daily.repo";

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn<(whereClause: SQL | undefined) => Promise<unknown[]>>(),
}));

vi.mock("#server/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (whereClause: SQL | undefined) => ({
          groupBy: () => ({
            orderBy: () => ({
              execute: () => executeMock(whereClause),
            }),
          }),
        }),
      }),
    }),
  },
}));

const pgDialect = new PgDialect();

function drizzleWrappedError(cause: unknown, query = "select ..."): Error {
  const err = new Error(`Failed query: ${query}`, { cause });
  err.name = "DrizzleQueryError";
  return err;
}

function postgresError(message: string, code: string): Error {
  const err = Object.assign(new Error(message), { code });
  err.name = "PostgresError";
  return err;
}

function addIsoDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function extractDateRange(whereClause: SQL | undefined): {
  start: string;
  end: string;
} {
  if (!whereClause) throw new Error("Missing WHERE clause");
  const { params } = pgDialect.sqlToQuery(whereClause);
  const isoDates = params.filter(
    (p): p is string => typeof p === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p),
  );
  if (isoDates.length < 2) {
    throw new Error(`Expected 2 ISO dates in query params, got ${JSON.stringify(params)}`);
  }
  return { start: isoDates[0]!, end: isoDates[1]! };
}

function sumTotals(rows: DailyAggregateRow[]) {
  return rows.reduce(
    (acc, row) => ({
      clicks: acc.clicks + Number(row.clicks),
      impressions: acc.impressions + Number(row.impressions),
      positionSum: acc.positionSum + Number(row.positionSum),
      positionCount: acc.positionCount + Number(row.positionCount),
    }),
    { clicks: 0, impressions: 0, positionSum: 0, positionCount: 0 },
  );
}

describe("isPostgresOutOfMemoryError", () => {
  it("detects Drizzle-wrapped Postgres 53200 / out of memory error", () => {
    const err = drizzleWrappedError(postgresError("out of memory", "53200"));
    expect(isPostgresOutOfMemoryError(err)).toBe(true);
  });

  it("detects deeply nested .cause chains", () => {
    const inner = postgresError("out of memory", "53200");
    const middle = drizzleWrappedError(inner);
    const outer = new Error("query failed", { cause: middle });
    expect(isPostgresOutOfMemoryError(outer)).toBe(true);
  });

  it("detects unwrapped Postgres 53200 and message variants", () => {
    expect(
      isPostgresOutOfMemoryError(postgresError("Out of memory", "53200")),
    ).toBe(true);
    expect(
      isPostgresOutOfMemoryError(
        drizzleWrappedError(new Error("ERROR: out_of_memory")),
      ),
    ).toBe(true);
    expect(
      isPostgresOutOfMemoryError(
        drizzleWrappedError(new Error("Out of memory while allocating")),
      ),
    ).toBe(true);
  });

  it("does not match non-OOM Postgres errors or generic errors", () => {
    expect(
      isPostgresOutOfMemoryError(
        drizzleWrappedError(postgresError("too many connections", "53300")),
      ),
    ).toBe(false);
    expect(
      isPostgresOutOfMemoryError(
        drizzleWrappedError(postgresError("connection failure", "08006")),
      ),
    ).toBe(false);
    expect(isPostgresOutOfMemoryError(new Error("syntax error"))).toBe(false);
    expect(isPostgresOutOfMemoryError(null)).toBe(false);
    expect(isPostgresOutOfMemoryError(undefined)).toBe(false);
    expect(isPostgresOutOfMemoryError("53200")).toBe(false);
  });

  it("terminates cleanly on cyclic .cause chains", () => {
    const cyclic = new Error("boom") as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    expect(isPostgresOutOfMemoryError(cyclic)).toBe(false);

    const a = new Error("a") as Error & { cause?: unknown };
    const b = new Error("b", { cause: a }) as Error & { cause?: unknown };
    a.cause = b;
    expect(isPostgresOutOfMemoryError(a)).toBe(false);
  });
});

describe("dailyAggregateByDateRangeChunked", () => {
  const startDate = "2026-05-01";
  const endDate = "2026-07-09"; // 70 days -> 3 chunks: 31 + 31 + 8
  const fixtureRows: DailyAggregateRow[] = Array.from({ length: 70 }, (_, i) => ({
    date: addIsoDays(startDate, i),
    clicks: i + 1,
    impressions: (i + 1) * 10,
    positionSum: (i % 5) + 1,
    positionCount: 1,
  }));

  beforeEach(() => {
    executeMock.mockReset();
  });

  it("falls back to 31-day chunks on Drizzle-wrapped 53200 OOM and returns identical totals", async () => {
    // Baseline: single unchunked query succeeds
    executeMock.mockImplementationOnce(async (whereClause) => {
      const { start, end } = extractDateRange(whereClause);
      return fixtureRows.filter((r) => String(r.date) >= start && String(r.date) <= end);
    });
    const singleQueryRows = await dailyAggregateByDateRangeChunked(
      [1],
      startDate,
      endDate,
      "all",
    );

    executeMock.mockReset();

    // Now simulate Drizzle-wrapped Postgres 53200 OOM on the initial full-range query
    const queriedRanges: Array<{ start: string; end: string }> = [];
    let attempt = 0;
    executeMock.mockImplementation(async (whereClause) => {
      const range = extractDateRange(whereClause);
      queriedRanges.push(range);
      attempt += 1;
      if (attempt === 1) {
        throw drizzleWrappedError(postgresError("out of memory", "53200"));
      }
      return fixtureRows.filter(
        (r) => String(r.date) >= range.start && String(r.date) <= range.end,
      );
    });

    const chunkedRows = await dailyAggregateByDateRangeChunked(
      [1],
      startDate,
      endDate,
      "all",
    );

    expect(queriedRanges).toEqual([
      { start: "2026-05-01", end: "2026-07-09" },
      { start: "2026-05-01", end: "2026-05-31" },
      { start: "2026-06-01", end: "2026-07-01" },
      { start: "2026-07-02", end: "2026-07-09" },
    ]);
    expect(chunkedRows).toEqual(singleQueryRows);
    expect(sumTotals(chunkedRows)).toEqual(sumTotals(singleQueryRows));
  });

  it("falls back to 31-day chunks for country-filtered queries on wrapped OOM", async () => {
    let attempt = 0;
    executeMock.mockImplementation(async (whereClause) => {
      const range = extractDateRange(whereClause);
      attempt += 1;
      if (attempt === 1) {
        throw new Error("outer wrapper", {
          cause: drizzleWrappedError(postgresError("out of memory", "53200")),
        });
      }
      return fixtureRows.filter(
        (r) => String(r.date) >= range.start && String(r.date) <= range.end,
      );
    });

    const rows = await dailyAggregateByDateRangeChunked(
      [1],
      startDate,
      endDate,
      "deu",
    );

    expect(attempt).toBe(4); // 1 failed full range + 3 chunks
    expect(rows).toEqual(fixtureRows);
    expect(sumTotals(rows)).toEqual(sumTotals(fixtureRows));
  });

  it("rethrows non-OOM DB errors without falling back to chunks", async () => {
    const connectionError = drizzleWrappedError(
      postgresError("connection failure", "08006"),
    );
    executeMock.mockRejectedValueOnce(connectionError);

    await expect(
      dailyAggregateByDateRangeChunked([1], startDate, endDate, "all"),
    ).rejects.toBe(connectionError);

    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("rethrows generic errors without falling back to chunks", async () => {
    const syntaxError = new Error("syntax error at or near SELECT");
    executeMock.mockRejectedValueOnce(syntaxError);

    await expect(
      dailyAggregateByDateRangeChunked([1], startDate, endDate, "all"),
    ).rejects.toBe(syntaxError);

    expect(executeMock).toHaveBeenCalledTimes(1);
  });
});
