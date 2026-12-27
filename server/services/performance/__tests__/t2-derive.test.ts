/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

const mocks = vi.hoisted(() => ({
  findProjectByIdAsSystem: vi.fn(),
  projectWindowAggregate: vi.fn(),
  priorWindowClicksAndCtrWithCwvPerformance: vi.fn(),
  averagesByProjectAndWindow: vi.fn(),
  idsByProjectAndOptionalPropertyId: vi.fn(),
  topQueriesByClicksInWindow: vi.fn(),
  dailyClicksAndPositionSeriesForQueries: vi.fn(),
  clicksSeriesForQuery: vi.fn(),
  positionSeriesForQuery: vi.fn(),
  topPagesByClicksInWindow: vi.fn(),
  sumByDateRange: vi.fn(),
  clicksSeriesForProject: vi.fn(),
  deleteProjectSnapshot: vi.fn(),
  insertProjectSnapshot: vi.fn(),
  deleteQuerySnapshots: vi.fn(),
  insertQuerySnapshot: vi.fn(),
  insertQuerySnapshots: vi.fn(),
  deletePageSnapshots: vi.fn(),
  insertPageSnapshot: vi.fn(),
  insertPageSnapshots: vi.fn(),
  deleteQueryVolatilities: vi.fn(),
  insertQueryVolatility: vi.fn(),
  insertQueryVolatilities: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  findProjectByIdAsSystem: mocks.findProjectByIdAsSystem,
}));

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  projectWindowAggregate: mocks.projectWindowAggregate,
  priorWindowClicksAndCtrWithCwvPerformance:
    mocks.priorWindowClicksAndCtrWithCwvPerformance,
}));

vi.mock("#server/repositories/cwv-run.repo", () => ({
  averagesByProjectAndWindow: mocks.averagesByProjectAndWindow,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  idsByProjectAndOptionalPropertyId: mocks.idsByProjectAndOptionalPropertyId,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  topQueriesByClicksInWindow: mocks.topQueriesByClicksInWindow,
  dailyClicksAndPositionSeriesForQueries:
    mocks.dailyClicksAndPositionSeriesForQueries,
  clicksSeriesForQuery: mocks.clicksSeriesForQuery,
  positionSeriesForQuery: mocks.positionSeriesForQuery,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  topPagesByClicksInWindow: mocks.topPagesByClicksInWindow,
}));

vi.mock("#server/repositories/unassigned-keyword-daily.repo", () => ({
  sumByDateRange: mocks.sumByDateRange,
  clicksSeriesForProject: mocks.clicksSeriesForProject,
}));

vi.mock("#server/repositories/snapshot.repo", () => ({
  deleteProjectSnapshot: mocks.deleteProjectSnapshot,
  insertProjectSnapshot: mocks.insertProjectSnapshot,
  deleteQuerySnapshots: mocks.deleteQuerySnapshots,
  insertQuerySnapshot: mocks.insertQuerySnapshot,
  insertQuerySnapshots: mocks.insertQuerySnapshots,
  deletePageSnapshots: mocks.deletePageSnapshots,
  insertPageSnapshot: mocks.insertPageSnapshot,
  insertPageSnapshots: mocks.insertPageSnapshots,
  deleteQueryVolatilities: mocks.deleteQueryVolatilities,
  insertQueryVolatility: mocks.insertQueryVolatility,
  insertQueryVolatilities: mocks.insertQueryVolatilities,
}));

import { runT2Derive } from "#server/services/performance/t2-derive";

const system = asSystem("t2-derive-test");
const NOW = new Date(2026, 6, 31, 14, 30, 0); // 2026-07-31 local
const VALID_FOR_DATE = "2026-07-31";
const THIRTY_DAYS_AGO = "2026-07-01";
const SIXTY_DAYS_AGO = "2026-06-01";

function totalDbCalls(): number {
  return Object.values(mocks).reduce(
    (sum, fn) => sum + fn.mock.calls.length,
    0,
  );
}

function makeTopQueries(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    query: `query-${idx + 1}`,
    clicks: (count - idx) * 10,
    impressions: (count - idx) * 100,
    ctr: 0.1,
    position: idx + 1.5,
  }));
}

function makeTopPages(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    page: `https://example.com/page-${idx + 1}`,
    clicks: (count - idx) * 15,
    impressions: (count - idx) * 150,
    ctr: 0.1,
    position: idx + 2.25,
  }));
}

function referenceVolatility(values: number[]): {
  volatilityScore: number;
  clickVariance: number;
} {
  if (values.length < 2) {
    return { volatilityScore: 0, clickVariance: 0 };
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const volatilityScore =
    mean === 0 ? 0 : Math.min((Math.sqrt(variance) / mean) * 100, 100);
  return { volatilityScore, clickVariance: variance };
}

describe("runT2Derive", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      fn.mockReset();
    }

    mocks.findProjectByIdAsSystem.mockResolvedValue({ id: 42 });
    mocks.projectWindowAggregate.mockResolvedValue({
      totalClicks: 1000,
      totalImpressions: 20000,
      avgCtr: 0.05,
      avgPosition: 6.4,
      dayCount: 30,
    });
    mocks.averagesByProjectAndWindow.mockResolvedValue({
      avgLcp: 2100,
      avgFid: 45,
      avgCls: 0.05,
      avgPerformanceScore: 88,
    });
    mocks.priorWindowClicksAndCtrWithCwvPerformance.mockResolvedValue({
      totalClicks: 800,
      avgCtr: 0.04,
      avgPerformanceScore: 80,
    });
    mocks.idsByProjectAndOptionalPropertyId.mockResolvedValue([101]);
    mocks.topQueriesByClicksInWindow.mockResolvedValue([]);
    mocks.dailyClicksAndPositionSeriesForQueries.mockResolvedValue([]);
    mocks.topPagesByClicksInWindow.mockResolvedValue([]);
    mocks.sumByDateRange.mockResolvedValue({ clicks: 0, impressions: 0 });
    mocks.clicksSeriesForProject.mockResolvedValue([]);
    mocks.deleteProjectSnapshot.mockResolvedValue(undefined);
    mocks.insertProjectSnapshot.mockResolvedValue([{ projectId: 42 }]);
    mocks.deleteQuerySnapshots.mockResolvedValue(undefined);
    mocks.insertQuerySnapshots.mockResolvedValue(undefined);
    mocks.deletePageSnapshots.mockResolvedValue(undefined);
    mocks.insertPageSnapshots.mockResolvedValue(undefined);
    mocks.deleteQueryVolatilities.mockResolvedValue(undefined);
    mocks.insertQueryVolatilities.mockResolvedValue(undefined);
  });

  it("throws ServiceError(404) and makes no other DB calls when project is missing", async () => {
    mocks.findProjectByIdAsSystem.mockResolvedValue(null);

    await expect(runT2Derive(system, 404, NOW)).rejects.toMatchObject({
      statusCode: 404,
      message: "Project 404 not found",
    });
    await expect(runT2Derive(system, 404, NOW)).rejects.toBeInstanceOf(
      ServiceError,
    );
    expect(mocks.idsByProjectAndOptionalPropertyId).not.toHaveBeenCalled();
    expect(mocks.projectWindowAggregate).not.toHaveBeenCalled();
  });

  it("batches a 10-query / 10-page project into 17 total DB calls (down from 84) with exact snapshot parity", async () => {
    const topQueries = makeTopQueries(10);
    const topPages = makeTopPages(10);
    mocks.topQueriesByClicksInWindow.mockResolvedValue(topQueries);
    mocks.topPagesByClicksInWindow.mockResolvedValue(topPages);

    // Date-ordered per query, covering multi-day changes, constant positions,
    // single-day series, zero-click series, high-variance (>100 CV cap), and
    // a query with no daily rows at all (query-10 omitted).
    const seriesByQuery: Record<
      string,
      Array<{ date: string; clicks: number; position: number | null }>
    > = {
      "query-1": [
        { date: "2026-07-01", clicks: 10, position: 3 },
        { date: "2026-07-02", clicks: 20, position: 3 },
        { date: "2026-07-03", clicks: 30, position: 2 },
        { date: "2026-07-04", clicks: 40, position: 4 },
      ],
      "query-2": [
        { date: "2026-07-01", clicks: 5, position: 5 },
        { date: "2026-07-02", clicks: 5, position: 5 },
        { date: "2026-07-03", clicks: 5, position: 5 },
      ],
      "query-3": [{ date: "2026-07-01", clicks: 12, position: 1 }],
      "query-4": [
        { date: "2026-07-01", clicks: 0, position: 8 },
        { date: "2026-07-02", clicks: 0, position: 9 },
      ],
      "query-5": [
        { date: "2026-07-01", clicks: 0, position: 10 },
        { date: "2026-07-02", clicks: 0, position: 11 },
        { date: "2026-07-03", clicks: 0, position: 12 },
        { date: "2026-07-04", clicks: 100, position: 1 },
      ],
      "query-6": [
        { date: "2026-07-01", clicks: 4, position: 6 },
        { date: "2026-07-02", clicks: 8, position: 6 },
      ],
      "query-7": [
        { date: "2026-07-01", clicks: 3, position: 7 },
        { date: "2026-07-02", clicks: 9, position: 5 },
      ],
      "query-8": [
        { date: "2026-07-01", clicks: 2, position: 9 },
        { date: "2026-07-02", clicks: 6, position: 9 },
      ],
      "query-9": [
        { date: "2026-07-01", clicks: 1, position: 11 },
        { date: "2026-07-02", clicks: 3, position: 10 },
      ],
      // query-10 intentionally has no daily rows
    };

    const batchedRows = Object.entries(seriesByQuery)
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([query, rows]) => rows.map((row) => ({ query, ...row })));
    mocks.dailyClicksAndPositionSeriesForQueries.mockResolvedValue(batchedRows);

    const callOrder: string[] = [];
    mocks.deleteProjectSnapshot.mockImplementation(async () => {
      callOrder.push("deleteProjectSnapshot");
    });
    mocks.insertProjectSnapshot.mockImplementation(async () => {
      callOrder.push("insertProjectSnapshot");
      return [{ projectId: 42 }];
    });
    mocks.deleteQuerySnapshots.mockImplementation(async () => {
      callOrder.push("deleteQuerySnapshots");
    });
    mocks.insertQuerySnapshots.mockImplementation(async () => {
      callOrder.push("insertQuerySnapshots");
    });
    mocks.deletePageSnapshots.mockImplementation(async () => {
      callOrder.push("deletePageSnapshots");
    });
    mocks.insertPageSnapshots.mockImplementation(async () => {
      callOrder.push("insertPageSnapshots");
    });
    mocks.deleteQueryVolatilities.mockImplementation(async () => {
      callOrder.push("deleteQueryVolatilities");
    });
    mocks.insertQueryVolatilities.mockImplementation(async () => {
      callOrder.push("insertQueryVolatilities");
    });

    const result = await runT2Derive(system, 42, NOW);

    expect(result).toEqual({
      status: "success",
      projectId: 42,
      projectSnapshotProjectId: 42,
      querySnapshotsCount: 10,
      pageSnapshotsCount: 10,
      queryVolatilitiesCount: 10,
    });

    // Concrete round-trip assertions (previously 84 sequential DB calls):
    // - idsByProjectAndOptionalPropertyId: 22 -> 1
    // - Step 4 series scans: 20 (10 position + 10 clicks) -> 1
    // - Snapshot inserts: 30 single-row -> 3 bulk
    // - Total: 1 (project) + 4 (Step 1 reads) + 2 (Step 1 writes) +
    //          3 (Step 2/3 reads) + 2 (Step 2 writes) + 2 (Step 3 writes) +
    //          1 (Step 4 read) + 2 (Step 4 writes) = 17 calls
    expect(mocks.idsByProjectAndOptionalPropertyId).toHaveBeenCalledTimes(1);
    expect(mocks.dailyClicksAndPositionSeriesForQueries).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.dailyClicksAndPositionSeriesForQueries).toHaveBeenCalledWith(
      [101],
      topQueries.map((q) => q.query),
      THIRTY_DAYS_AGO,
      VALID_FOR_DATE,
    );
    expect(mocks.clicksSeriesForQuery).not.toHaveBeenCalled();
    expect(mocks.positionSeriesForQuery).not.toHaveBeenCalled();
    expect(mocks.clicksSeriesForProject).not.toHaveBeenCalled();
    expect(mocks.insertQuerySnapshot).not.toHaveBeenCalled();
    expect(mocks.insertPageSnapshot).not.toHaveBeenCalled();
    expect(mocks.insertQueryVolatility).not.toHaveBeenCalled();
    expect(mocks.insertQuerySnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.insertPageSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.insertQueryVolatilities).toHaveBeenCalledTimes(1);
    expect(totalDbCalls()).toBe(17);

    // Every table preserves delete-before-insert semantics for validForDate
    expect(callOrder.indexOf("deleteProjectSnapshot")).toBeLessThan(
      callOrder.indexOf("insertProjectSnapshot"),
    );
    expect(callOrder.indexOf("deleteQuerySnapshots")).toBeLessThan(
      callOrder.indexOf("insertQuerySnapshots"),
    );
    expect(callOrder.indexOf("deletePageSnapshots")).toBeLessThan(
      callOrder.indexOf("insertPageSnapshots"),
    );
    expect(callOrder.indexOf("deleteQueryVolatilities")).toBeLessThan(
      callOrder.indexOf("insertQueryVolatilities"),
    );

    // Verify project_snapshots payload
    expect(mocks.insertProjectSnapshot).toHaveBeenCalledWith({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      metrics: {
        clicks: 1000,
        impressions: 20000,
        ctr: 0.05,
        position: 6.4,
        avg_lcp: 2100,
        avg_fid: 45,
        avg_cls: 0.05,
        performance_score: 88,
      },
      vs30dAgo: {
        delta_clicks: 200,
        delta_ctr: 0.05 - 0.04,
        delta_performance: 8,
        change_percent: 25,
      },
    });

    // Verify prior window date boundaries
    expect(
      mocks.priorWindowClicksAndCtrWithCwvPerformance,
    ).toHaveBeenCalledWith(
      42,
      SIXTY_DAYS_AGO,
      THIRTY_DAYS_AGO,
      new Date(2026, 5, 1, 0, 0, 0, 0),
      new Date(2026, 6, 1, 0, 0, 0, 0),
    );

    // Verify query_snapshots bulk payload
    expect(mocks.insertQuerySnapshots).toHaveBeenCalledWith(
      topQueries.map((q) => ({
        projectId: 42,
        validForDate: VALID_FOR_DATE,
        query: q.query,
        clicks: q.clicks,
        impressions: q.impressions,
        ctr: q.ctr,
        position: q.position,
      })),
    );

    // Verify page_snapshots bulk payload
    expect(mocks.insertPageSnapshots).toHaveBeenCalledWith(
      topPages.map((p) => ({
        projectId: 42,
        pageId: null,
        validForDate: VALID_FOR_DATE,
        clicks: p.clicks,
        impressions: p.impressions,
        ctr: p.ctr,
        position: p.position,
      })),
    );

    // Verify query_volatilities bulk payload parity
    const insertedVolatilities =
      mocks.insertQueryVolatilities.mock.calls[0]![0];
    expect(insertedVolatilities).toHaveLength(10);

    // query-1: clicks [10,20,30,40], positions [3,3,2,4] -> 2 changes
    const q1Ref = referenceVolatility([10, 20, 30, 40]);
    expect(insertedVolatilities[0]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-1",
      windowDays: 30,
      positionDelta: 2,
      clicksDelta: q1Ref.clickVariance,
      impressionsDelta: 0,
      volatilityScore: q1Ref.volatilityScore,
    });

    // query-2: constant clicks [5,5,5] & constant positions [5,5,5]
    expect(insertedVolatilities[1]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-2",
      windowDays: 30,
      positionDelta: 0,
      clicksDelta: 0,
      impressionsDelta: 0,
      volatilityScore: 0,
    });

    // query-3: single day -> 0 changes, 0 variance, 0 volatility
    expect(insertedVolatilities[2]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-3",
      windowDays: 30,
      positionDelta: 0,
      clicksDelta: 0,
      impressionsDelta: 0,
      volatilityScore: 0,
    });

    // query-4: zero clicks across 2 days, position changed once
    expect(insertedVolatilities[3]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-4",
      windowDays: 30,
      positionDelta: 1,
      clicksDelta: 0,
      impressionsDelta: 0,
      volatilityScore: 0,
    });

    // query-5: CV > 100% is capped at 100
    const q5Ref = referenceVolatility([0, 0, 0, 100]);
    expect(q5Ref.volatilityScore).toBe(100);
    expect(insertedVolatilities[4]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-5",
      windowDays: 30,
      positionDelta: 3,
      clicksDelta: q5Ref.clickVariance,
      impressionsDelta: 0,
      volatilityScore: 100,
    });

    // query-10: no daily rows -> all zeros
    expect(insertedVolatilities[9]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: "query-10",
      windowDays: 30,
      positionDelta: 0,
      clicksDelta: 0,
      impressionsDelta: 0,
      volatilityScore: 0,
    });
  });

  it("handles synthetic unassigned query sorting, null positionDelta, and tie ordering", async () => {
    // 10 real queries, with query-2 tied at 90 clicks with unassigned bucket
    const realQueries = makeTopQueries(10);
    mocks.topQueriesByClicksInWindow.mockResolvedValue(realQueries);
    mocks.topPagesByClicksInWindow.mockResolvedValue(makeTopPages(10));
    mocks.sumByDateRange.mockResolvedValue({ clicks: 90, impressions: 450 });
    mocks.clicksSeriesForProject.mockResolvedValue([20, 40, 30]);
    mocks.dailyClicksAndPositionSeriesForQueries.mockResolvedValue([
      { query: "query-1", date: "2026-07-01", clicks: 50, position: 1 },
      { query: "query-1", date: "2026-07-02", clicks: 50, position: 2 },
    ]);

    const result = await runT2Derive(system, 42, NOW);

    expect(result.querySnapshotsCount).toBe(10);
    expect(result.queryVolatilitiesCount).toBe(10);

    // Total DB calls: 17 + 1 (clicksSeriesForProject) = 18 (down from 81)
    expect(totalDbCalls()).toBe(18);

    // Stable sort keeps query-1 (100), query-2 (90), then synthetic unassigned (90),
    // pushing query-10 (10) out of the top 10.
    const insertedQueries = mocks.insertQuerySnapshots.mock.calls[0]![0];
    expect(insertedQueries.map((row: { query: string }) => row.query)).toEqual([
      "query-1",
      "query-2",
      UNASSIGNED_KEYWORD_QUERY,
      "query-3",
      "query-4",
      "query-5",
      "query-6",
      "query-7",
      "query-8",
      "query-9",
    ]);
    expect(insertedQueries[2]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: UNASSIGNED_KEYWORD_QUERY,
      clicks: 90,
      impressions: 450,
      ctr: 90 / 450,
      position: null,
    });

    // Batched GSC query scan MUST exclude the synthetic unassigned query
    expect(mocks.dailyClicksAndPositionSeriesForQueries).toHaveBeenCalledWith(
      [101],
      [
        "query-1",
        "query-2",
        "query-3",
        "query-4",
        "query-5",
        "query-6",
        "query-7",
        "query-8",
        "query-9",
      ],
      THIRTY_DAYS_AGO,
      VALID_FOR_DATE,
    );
    expect(mocks.clicksSeriesForProject).toHaveBeenCalledTimes(1);
    expect(mocks.clicksSeriesForProject).toHaveBeenCalledWith(
      42,
      UNASSIGNED_KEYWORD_COUNTRY_ALL,
      THIRTY_DAYS_AGO,
      VALID_FOR_DATE,
    );

    const insertedVolatilities =
      mocks.insertQueryVolatilities.mock.calls[0]![0];
    const unassignedRef = referenceVolatility([20, 40, 30]);
    expect(insertedVolatilities[2]).toEqual({
      projectId: 42,
      validForDate: VALID_FOR_DATE,
      query: UNASSIGNED_KEYWORD_QUERY,
      windowDays: 30,
      positionDelta: null,
      clicksDelta: unassignedRef.clickVariance,
      impressionsDelta: 0,
      volatilityScore: unassignedRef.volatilityScore,
    });
  });

  it("handles null prior CWV score and zero prior clicks without coercing null to zero", async () => {
    mocks.priorWindowClicksAndCtrWithCwvPerformance.mockResolvedValue({
      totalClicks: 0,
      avgCtr: 0,
      avgPerformanceScore: null,
    });

    await runT2Derive(system, 42, NOW);

    expect(mocks.insertProjectSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        vs30dAgo: {
          delta_clicks: 1000,
          delta_ctr: 0.05,
          delta_performance: undefined,
          change_percent: 0,
        },
      }),
    );
  });

  it("skips GSC query/page reads and empty bulk inserts when a project has no GSC properties", async () => {
    mocks.idsByProjectAndOptionalPropertyId.mockResolvedValue([]);

    const result = await runT2Derive(system, 42, NOW);

    expect(result).toEqual({
      status: "success",
      projectId: 42,
      projectSnapshotProjectId: 42,
      querySnapshotsCount: 0,
      pageSnapshotsCount: 0,
      queryVolatilitiesCount: 0,
    });

    expect(mocks.topQueriesByClicksInWindow).not.toHaveBeenCalled();
    expect(mocks.sumByDateRange).not.toHaveBeenCalled();
    expect(mocks.topPagesByClicksInWindow).not.toHaveBeenCalled();
    expect(mocks.dailyClicksAndPositionSeriesForQueries).not.toHaveBeenCalled();
    expect(mocks.clicksSeriesForProject).not.toHaveBeenCalled();

    // Deletes still run so stale rows for validForDate are cleared
    expect(mocks.deleteQuerySnapshots).toHaveBeenCalledWith(42, VALID_FOR_DATE);
    expect(mocks.deletePageSnapshots).toHaveBeenCalledWith(42, VALID_FOR_DATE);
    expect(mocks.deleteQueryVolatilities).toHaveBeenCalledWith(
      42,
      VALID_FOR_DATE,
    );
    expect(mocks.insertQuerySnapshots).not.toHaveBeenCalled();
    expect(mocks.insertPageSnapshots).not.toHaveBeenCalled();
    expect(mocks.insertQueryVolatilities).not.toHaveBeenCalled();
  });

  it("skips bulk inserts and volatility series scan when properties exist but return no queries or pages", async () => {
    const result = await runT2Derive(system, 42, NOW);

    expect(result).toEqual({
      status: "success",
      projectId: 42,
      projectSnapshotProjectId: 42,
      querySnapshotsCount: 0,
      pageSnapshotsCount: 0,
      queryVolatilitiesCount: 0,
    });

    expect(mocks.dailyClicksAndPositionSeriesForQueries).not.toHaveBeenCalled();
    expect(mocks.clicksSeriesForProject).not.toHaveBeenCalled();
    expect(mocks.insertQuerySnapshots).not.toHaveBeenCalled();
    expect(mocks.insertPageSnapshots).not.toHaveBeenCalled();
    expect(mocks.insertQueryVolatilities).not.toHaveBeenCalled();
  });

  it("keeps concurrent GSC hypertable queries at or below 2 throughout derivation", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const trackGsc =
      <T>(value: T) =>
      async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return value;
      };

    mocks.projectWindowAggregate.mockImplementation(
      trackGsc({
        totalClicks: 100,
        totalImpressions: 1000,
        avgCtr: 0.1,
        avgPosition: 5,
        dayCount: 30,
      }),
    );
    mocks.priorWindowClicksAndCtrWithCwvPerformance.mockImplementation(
      trackGsc({
        totalClicks: 80,
        avgCtr: 0.08,
        avgPerformanceScore: 75,
      }),
    );
    mocks.topQueriesByClicksInWindow.mockImplementation(
      trackGsc(makeTopQueries(10)),
    );
    mocks.topPagesByClicksInWindow.mockImplementation(
      trackGsc(makeTopPages(10)),
    );
    mocks.sumByDateRange.mockImplementation(
      trackGsc({ clicks: 50, impressions: 500 }),
    );
    mocks.dailyClicksAndPositionSeriesForQueries.mockImplementation(
      trackGsc([
        { query: "query-1", date: "2026-07-01", clicks: 10, position: 2 },
        { query: "query-1", date: "2026-07-02", clicks: 20, position: 3 },
      ]),
    );
    mocks.clicksSeriesForProject.mockImplementation(trackGsc([10, 20]));

    await runT2Derive(system, 42, NOW);

    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(maxInFlight).toBe(2);
  });
});
