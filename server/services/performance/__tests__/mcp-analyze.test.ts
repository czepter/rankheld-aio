/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  findByProjectIds: vi.fn(),
  queryTopWinnersAndLosers: vi.fn(),
  queryListByDateRange: vi.fn(),
  pageTopWinnersAndLosers: vi.fn(),
  pageListByDateRange: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.findByProjectIds,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  topWinnersAndLosersByDateRange: mocks.queryTopWinnersAndLosers,
  listByDateRange: mocks.queryListByDateRange,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  topWinnersAndLosersByDateRange: mocks.pageTopWinnersAndLosers,
  listByDateRange: mocks.pageListByDateRange,
}));

import {
  analyzeProjectPerformanceForMcp,
  type McpPerformanceFocus,
  type McpPerformanceItem,
} from "#server/services/performance/mcp-analyze";

type RawDailyRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

type AggregatedRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

/**
 * Reference implementation of the legacy JS aggregation in `mcp-analyze.ts`
 * (with deterministic key tie-break matching the SQL `ORDER BY ..., key ASC`).
 */
function legacyAggregate(rows: RawDailyRow[]): AggregatedRow[] {
  const byKey = new Map<
    string,
    {
      clicks: number;
      impressions: number;
      ctrTotal: number;
      positionTotal: number;
      positionCount: number;
      count: number;
    }
  >();

  for (const row of rows) {
    const agg = byKey.get(row.key) ?? {
      clicks: 0,
      impressions: 0,
      ctrTotal: 0,
      positionTotal: 0,
      positionCount: 0,
      count: 0,
    };
    agg.clicks += row.clicks;
    agg.impressions += row.impressions;
    agg.ctrTotal += row.ctr;
    agg.count += 1;
    if (row.position !== null) {
      agg.positionTotal += row.position;
      agg.positionCount += 1;
    }
    byKey.set(row.key, agg);
  }

  return [...byKey.entries()].map(([key, agg]) => ({
    key,
    clicks: agg.clicks,
    impressions: agg.impressions,
    ctr: agg.count > 0 ? agg.ctrTotal / agg.count : 0,
    position:
      agg.positionCount > 0 ? agg.positionTotal / agg.positionCount : null,
  }));
}

function sqlTopWinnersAndLosers(rows: RawDailyRow[], limit = 10) {
  const agg = legacyAggregate(rows);
  const winners = [...agg]
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.impressions - a.impressions ||
        a.key.localeCompare(b.key),
    )
    .slice(0, limit);
  const losers = [...agg]
    .filter((row) => row.impressions > 0)
    .sort((a, b) => {
      const posA = a.position ?? 0;
      const posB = b.position ?? 0;
      return (
        posB - posA ||
        b.impressions - a.impressions ||
        a.key.localeCompare(b.key)
      );
    })
    .slice(0, limit);
  return { winners, losers };
}

function legacyAnalyze(
  rawQueries: RawDailyRow[],
  rawPages: RawDailyRow[],
  focus: McpPerformanceFocus,
) {
  const warnings: string[] = [];
  const winners: McpPerformanceItem[] = [];
  const losers: McpPerformanceItem[] = [];

  if (focus === "queries" || focus === "mixed") {
    const q = sqlTopWinnersAndLosers(rawQueries, 10);
    winners.push(
      ...q.winners.map((r) => ({
        type: "query" as const,
        value: r.key,
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      })),
    );
    losers.push(
      ...q.losers.map((r) => ({
        type: "query" as const,
        value: r.key,
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      })),
    );
  }

  if (focus === "pages" || focus === "mixed") {
    const p = sqlTopWinnersAndLosers(rawPages, 10);
    winners.push(
      ...p.winners.map((r) => ({
        type: "page" as const,
        value: r.key,
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      })),
    );
    losers.push(
      ...p.losers.map((r) => ({
        type: "page" as const,
        value: r.key,
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      })),
    );
  }

  if (focus === "cwv") {
    warnings.push("CWV MCP analysis is not available in this tool yet.");
  }
  if (winners.length === 0 && losers.length === 0 && warnings.length === 0) {
    warnings.push("No GSC rows matched the requested date range.");
  }

  return { winners, losers, warnings };
}

function wireRawFixture(rawQueries: RawDailyRow[], rawPages: RawDailyRow[]) {
  mocks.queryTopWinnersAndLosers.mockImplementation(
    async (_ids: number[], _from: string, _to: string, limit = 10) => {
      const { winners, losers } = sqlTopWinnersAndLosers(rawQueries, limit);
      return {
        winners: winners.map((r) => ({
          query: r.key,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        })),
        losers: losers.map((r) => ({
          query: r.key,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        })),
      };
    },
  );

  mocks.pageTopWinnersAndLosers.mockImplementation(
    async (_ids: number[], _from: string, _to: string, limit = 10) => {
      const { winners, losers } = sqlTopWinnersAndLosers(rawPages, limit);
      return {
        winners: winners.map((r) => ({
          pageUrl: r.key,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        })),
        losers: losers.map((r) => ({
          pageUrl: r.key,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        })),
      };
    },
  );
}

describe("analyzeProjectPerformanceForMcp", () => {
  const sampleQueries: RawDailyRow[] = [
    { key: "alpha", clicks: 10, impressions: 100, ctr: 0.1, position: 3.0 },
    { key: "alpha", clicks: 20, impressions: 400, ctr: 0.05, position: 5.0 },
    { key: "beta", clicks: 50, impressions: 500, ctr: 0.1, position: 1.5 },
    { key: "gamma", clicks: 0, impressions: 250, ctr: 0, position: 42.5 },
    { key: "zero-imp", clicks: 0, impressions: 0, ctr: 0, position: 88.0 },
    { key: "null-pos", clicks: 2, impressions: 40, ctr: 0.05, position: null },
    ...Array.from({ length: 12 }, (_, i) => ({
      key: `q-${String(i).padStart(2, "0")}`,
      clicks: i + 1,
      impressions: (i + 1) * 15,
      ctr: 1 / 15,
      position: 10 + i * 2.5,
    })),
  ];

  const samplePages: RawDailyRow[] = [
    {
      key: "https://example.com/a",
      clicks: 30,
      impressions: 300,
      ctr: 0.1,
      position: 2.0,
    },
    {
      key: "https://example.com/a",
      clicks: 15,
      impressions: 300,
      ctr: 0.05,
      position: 4.0,
    },
    {
      key: "https://example.com/zero",
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 99.0,
    },
    ...Array.from({ length: 12 }, (_, i) => ({
      key: `https://example.com/p-${String(i).padStart(2, "0")}`,
      clicks: i * 2,
      impressions: (i + 1) * 20,
      ctr: 0.04,
      position: 15 + i * 3,
    })),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({ id: 42, cuid: "proj_1" });
    mocks.findByProjectIds.mockResolvedValue([{ id: 101 }, { id: 102 }]);
    wireRawFixture(sampleQueries, samplePages);
  });

  it.each(["queries", "pages", "mixed"] as const)(
    "matches legacy JS aggregation output exactly for focus=%s",
    async (focus) => {
      const actual = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
        from: "2026-07-01",
        to: "2026-07-31",
        focus,
      });

      const expected = legacyAnalyze(sampleQueries, samplePages, focus);
      expect(actual).toEqual(expected);

      expect(mocks.queryListByDateRange).not.toHaveBeenCalled();
      expect(mocks.pageListByDateRange).not.toHaveBeenCalled();

      if (focus === "queries") {
        expect(mocks.queryTopWinnersAndLosers).toHaveBeenCalledWith(
          [101, 102],
          "2026-07-01",
          "2026-07-31",
          10,
        );
        expect(mocks.pageTopWinnersAndLosers).not.toHaveBeenCalled();
      } else if (focus === "pages") {
        expect(mocks.pageTopWinnersAndLosers).toHaveBeenCalledWith(
          [101, 102],
          "2026-07-01",
          "2026-07-31",
          10,
        );
        expect(mocks.queryTopWinnersAndLosers).not.toHaveBeenCalled();
      } else {
        expect(mocks.queryTopWinnersAndLosers).toHaveBeenCalledTimes(1);
        expect(mocks.pageTopWinnersAndLosers).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("runs query and page SQL queries concurrently via Promise.all (concurrency = 2) for focus='mixed'", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let releaseQuery!: () => void;
    let releasePage!: () => void;
    let bothStarted!: () => void;
    const bothStartedPromise = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });

    mocks.queryTopWinnersAndLosers.mockImplementation(
      () =>
        new Promise((resolve) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          if (inFlight === 2) bothStarted();
          releaseQuery = () => {
            inFlight -= 1;
            resolve({ winners: [], losers: [] });
          };
        }),
    );

    mocks.pageTopWinnersAndLosers.mockImplementation(
      () =>
        new Promise((resolve) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          if (inFlight === 2) bothStarted();
          releasePage = () => {
            inFlight -= 1;
            resolve({ winners: [], losers: [] });
          };
        }),
    );

    const pending = analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-31",
      focus: "mixed",
    });

    // If sequential, this promise would never resolve.
    await bothStartedPromise;
    expect(maxInFlight).toBe(2);

    releaseQuery();
    releasePage();
    await pending;

    expect(inFlight).toBe(0);
    expect(maxInFlight).toBe(2);
  });

  it("includes zero-impression rows in winners, excludes them from losers, and suppresses empty-range warning when winners is non-empty", async () => {
    const onlyZeroImp: RawDailyRow[] = [
      { key: "ghost-query", clicks: 0, impressions: 0, ctr: 0, position: 50 },
    ];
    wireRawFixture(onlyZeroImp, []);

    const result = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-31",
      focus: "queries",
    });

    expect(result).toEqual({
      winners: [
        {
          type: "query",
          value: "ghost-query",
          clicks: 0,
          impressions: 0,
          ctr: 0,
          position: 50,
        },
      ],
      losers: [],
      warnings: [],
    });
  });

  it("returns empty-range warning when no rows match the date range", async () => {
    wireRawFixture([], []);

    const result = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-31",
      focus: "mixed",
    });

    expect(result).toEqual({
      winners: [],
      losers: [],
      warnings: ["No GSC rows matched the requested date range."],
    });
  });

  it("returns warning and skips GSC daily queries when no GSC properties are linked", async () => {
    mocks.findByProjectIds.mockResolvedValue([]);

    const result = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-31",
      focus: "mixed",
    });

    expect(result).toEqual({
      winners: [],
      losers: [],
      warnings: ["No GSC properties are linked to this project."],
    });
    expect(mocks.queryTopWinnersAndLosers).not.toHaveBeenCalled();
    expect(mocks.pageTopWinnersAndLosers).not.toHaveBeenCalled();
  });

  it("returns CWV warning and skips GSC daily queries for focus='cwv'", async () => {
    const result = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-31",
      focus: "cwv",
    });

    expect(result).toEqual({
      winners: [],
      losers: [],
      warnings: ["CWV MCP analysis is not available in this tool yet."],
    });
    expect(mocks.queryTopWinnersAndLosers).not.toHaveBeenCalled();
    expect(mocks.pageTopWinnersAndLosers).not.toHaveBeenCalled();
  });

  it("reduces transferred rows from 100,000 raw daily rows to <= 40 rows with exact output parity", async () => {
    // 50,000 raw daily query rows (5,000 distinct queries x 10 days)
    // + 50,000 raw daily page rows (5,000 distinct pages x 10 days) = 100,000 raw rows
    const rawQueries: RawDailyRow[] = [];
    const rawPages: RawDailyRow[] = [];

    for (let day = 0; day < 10; day += 1) {
      for (let i = 0; i < 5_000; i += 1) {
        const clicks = i % 97 === 0 ? 5000 - i : i % 13;
        const impressions = i % 250 === 0 ? 0 : (i % 50) * 10 + 1;
        rawQueries.push({
          key: `query-${String(i).padStart(4, "0")}`,
          clicks,
          impressions,
          ctr: impressions > 0 ? clicks / impressions : 0,
          position: 1 + ((i * 7 + day) % 90) * 0.5,
        });
        rawPages.push({
          key: `https://example.com/page-${String(i).padStart(4, "0")}`,
          clicks,
          impressions,
          ctr: impressions > 0 ? clicks / impressions : 0,
          position: 1 + ((i * 11 + day) % 85) * 0.5,
        });
      }
    }

    expect(rawQueries.length + rawPages.length).toBe(100_000);

    let transferredRows = 0;
    mocks.queryTopWinnersAndLosers.mockImplementation(
      async (_ids: number[], _from: string, _to: string, limit = 10) => {
        const { winners, losers } = sqlTopWinnersAndLosers(rawQueries, limit);
        transferredRows += winners.length + losers.length;
        return {
          winners: winners.map((r) => ({
            query: r.key,
            clicks: r.clicks,
            impressions: r.impressions,
            ctr: r.ctr,
            position: r.position,
          })),
          losers: losers.map((r) => ({
            query: r.key,
            clicks: r.clicks,
            impressions: r.impressions,
            ctr: r.ctr,
            position: r.position,
          })),
        };
      },
    );
    mocks.pageTopWinnersAndLosers.mockImplementation(
      async (_ids: number[], _from: string, _to: string, limit = 10) => {
        const { winners, losers } = sqlTopWinnersAndLosers(rawPages, limit);
        transferredRows += winners.length + losers.length;
        return {
          winners: winners.map((r) => ({
            pageUrl: r.key,
            clicks: r.clicks,
            impressions: r.impressions,
            ctr: r.ctr,
            position: r.position,
          })),
          losers: losers.map((r) => ({
            pageUrl: r.key,
            clicks: r.clicks,
            impressions: r.impressions,
            ctr: r.ctr,
            position: r.position,
          })),
        };
      },
    );

    const actual = await analyzeProjectPerformanceForMcp("user_1", "proj_1", {
      from: "2026-07-01",
      to: "2026-07-10",
      focus: "mixed",
    });
    const expected = legacyAnalyze(rawQueries, rawPages, "mixed");

    expect(transferredRows).toBeLessThanOrEqual(40);
    expect(transferredRows).toBe(40);
    expect(actual).toEqual(expected);
  });
});
