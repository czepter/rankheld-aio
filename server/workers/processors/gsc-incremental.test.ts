/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscLevel } from "~~/shared/types/gsc";

const mocks = vi.hoisted(() => ({
  redisSet: vi.fn(),
  redisDel: vi.fn(),
  loadGscPropertyForSync: vi.fn(),
  markGscPropertySynced: vi.fn(),
  persistGscLevelRows: vi.fn(),
  gscQuery: vi.fn(),
  decryptToken: vi.fn(),
  publishProjectEvent: vi.fn(),
  enqueueBrandRollup: vi.fn(),
  enqueueProjectRecommendations: vi.fn(),
  unassignedKeywordDeriveAdd: vi.fn(),
  refreshProjectKeywordQueriesForProject: vi.fn(),
  updateLatestProjectSyncJobStatus: vi.fn(),
  notifyGscAuthExpired: vi.fn(),
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({
    set: mocks.redisSet,
    del: mocks.redisDel,
  }),
}));

vi.mock("#server/services/gsc/incremental-sync", () => ({
  loadGscPropertyForSync: mocks.loadGscPropertyForSync,
  markGscPropertySynced: mocks.markGscPropertySynced,
  persistGscLevelRows: mocks.persistGscLevelRows,
}));

vi.mock("../lib/gsc-client", () => ({
  GscClient: class {
    query = mocks.gscQuery;
  },
  GscClientError: class extends Error {
    constructor(
      message: string,
      public code: string,
    ) {
      super(message);
    }
  },
  isGscReauthorizationRequiredError: () => false,
}));

vi.mock("#server/utils/gsc-oauth", () => ({
  decryptToken: mocks.decryptToken,
}));

vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createProgressEvent: (task: string, percent: number, eta: number) => ({
    type: "progress",
    task,
    percent,
    eta,
  }),
  createErrorEvent: (message: string) => ({ type: "error", message }),
}));

vi.mock("#server/services/gsc/brand-rollup-enqueue", () => ({
  enqueueBrandRollup: mocks.enqueueBrandRollup,
}));

vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueProjectRecommendations: mocks.enqueueProjectRecommendations,
}));

vi.mock("../queues", () => ({
  queues: {
    unassignedKeywordDerive: {
      add: mocks.unassignedKeywordDeriveAdd,
    },
  },
}));

vi.mock("#server/services/gsc/keyword-queries-refresh", () => ({
  refreshProjectKeywordQueriesForProject:
    mocks.refreshProjectKeywordQueriesForProject,
}));

vi.mock("#server/services/gsc/sync-overview", () => ({
  updateLatestProjectSyncJobStatus: mocks.updateLatestProjectSyncJobStatus,
}));

vi.mock("../lib/gsc-auth-expired-notification", () => ({
  notifyGscAuthExpired: mocks.notifyGscAuthExpired,
}));

vi.mock("../lib/job-logger", () => {
  const noopLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => noopLogger,
  };
  return {
    jobLogger: () => noopLogger,
  };
});

import {
  DEFAULT_INCREMENTAL_WINDOW_DAYS,
  processGscIncremental,
  resolveIncrementalDateRange,
  type GscIncrementalJob,
} from "./gsc-incremental";

function makeJob(
  overrides: Partial<GscIncrementalJob["data"]> = {},
): GscIncrementalJob {
  return {
    id: "job-1",
    data: {
      projectGscPropertyId: 101,
      projectId: 55,
      ...overrides,
    },
    updateProgress: vi.fn(async () => undefined),
  };
}

describe("resolveIncrementalDateRange", () => {
  const fixedNow = new Date("2026-07-20T12:00:00.000Z");

  it("defaults to the 5-day lookback window when no overrides are given", () => {
    expect(resolveIncrementalDateRange({}, fixedNow)).toEqual({
      startDate: "2026-07-15",
      endDate: "2026-07-20",
      windowDays: DEFAULT_INCREMENTAL_WINDOW_DAYS,
    });
  });

  it("supports explicit startDate and endDate for catch-up runs", () => {
    expect(
      resolveIncrementalDateRange(
        { startDate: "2026-07-01", endDate: "2026-07-18" },
        fixedNow,
      ),
    ).toEqual({
      startDate: "2026-07-01",
      endDate: "2026-07-18",
      windowDays: 17,
    });
  });

  it("defaults endDate to today when only startDate is provided", () => {
    expect(
      resolveIncrementalDateRange({ startDate: "2026-07-05" }, fixedNow),
    ).toEqual({
      startDate: "2026-07-05",
      endDate: "2026-07-20",
      windowDays: 15,
    });
  });

  it("supports windowDays override for catch-up runs", () => {
    expect(resolveIncrementalDateRange({ windowDays: 14 }, fixedNow)).toEqual({
      startDate: "2026-07-06",
      endDate: "2026-07-20",
      windowDays: 14,
    });
  });

  it("rejects inverted or malformed catch-up date ranges", () => {
    expect(() =>
      resolveIncrementalDateRange(
        { startDate: "2026-07-25", endDate: "2026-07-20" },
        fixedNow,
      ),
    ).toThrow(/startDate.*after endDate/);

    expect(() =>
      resolveIncrementalDateRange({ startDate: "2026-02-30" }, fixedNow),
    ).toThrow(/not a valid calendar date/);

    expect(() =>
      resolveIncrementalDateRange({ windowDays: 0 }, fixedNow),
    ).toThrow(/positive integer/);
  });
});

describe("processGscIncremental", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      fn.mockReset();
    }
    mocks.redisSet.mockResolvedValue("OK");
    mocks.redisDel.mockResolvedValue(1);
    mocks.decryptToken.mockResolvedValue("token");
    mocks.loadGscPropertyForSync.mockResolvedValue({
      id: 101,
      propertyUrl: "sc-domain:example.com",
      gscConnection: {
        accessTokenEncrypted: "enc-access",
        refreshTokenEncrypted: "enc-refresh",
        googleAccountEmail: "owner@example.com",
      },
    });
    mocks.persistGscLevelRows.mockResolvedValue(undefined);
    mocks.markGscPropertySynced.mockResolvedValue(undefined);
    mocks.publishProjectEvent.mockResolvedValue(undefined);
    mocks.enqueueBrandRollup.mockResolvedValue(undefined);
    mocks.enqueueProjectRecommendations.mockResolvedValue(undefined);
    mocks.unassignedKeywordDeriveAdd.mockResolvedValue(undefined);
    mocks.refreshProjectKeywordQueriesForProject.mockResolvedValue({
      upsertedCount: 0,
    });
    mocks.updateLatestProjectSyncJobStatus.mockResolvedValue(undefined);
  });

  it("persists 25,000-row pages across all 7 levels, updates lastSyncAt, and triggers follow-ups", async () => {
    const fullPage = Array.from({ length: 25_000 }, (_, i) => ({
      keys: ["2026-07-19", `k-${i}`, `https://example.com/${i}`],
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 4,
    }));

    mocks.gscQuery.mockImplementation(
      async (
        _url: string,
        _level: GscLevel,
        _start: string,
        _end: string,
        startRow: number,
      ) => (startRow === 0 ? fullPage : []),
    );

    const result = await processGscIncremental(makeJob());

    expect(result).toEqual({ success: true });
    expect(mocks.persistGscLevelRows).toHaveBeenCalledTimes(7);
    expect(mocks.markGscPropertySynced).toHaveBeenCalledTimes(1);
    expect(mocks.markGscPropertySynced).toHaveBeenCalledWith(
      101,
      expect.any(Date),
    );
    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledWith(
      55,
      {
        startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        propertyIds: [101],
      },
    );
    expect(mocks.unassignedKeywordDeriveAdd).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueProjectRecommendations).toHaveBeenCalledWith(
      55,
      "gsc-incremental",
    );
    expect(mocks.redisDel).toHaveBeenCalledWith("gsc-incremental-lock:101");
  });

  it("does NOT update lastSyncAt or run follow-ups if any chunk fails", async () => {
    mocks.gscQuery.mockResolvedValue([
      {
        keys: ["2026-07-19"],
        clicks: 2,
        impressions: 20,
        ctr: 0.1,
        position: 3,
      },
    ]);
    mocks.persistGscLevelRows
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("db write failed"));

    await expect(processGscIncremental(makeJob())).rejects.toThrow(
      "db write failed",
    );

    expect(mocks.markGscPropertySynced).not.toHaveBeenCalled();
    expect(mocks.refreshProjectKeywordQueriesForProject).not.toHaveBeenCalled();
    expect(mocks.unassignedKeywordDeriveAdd).not.toHaveBeenCalled();
    expect(mocks.enqueueBrandRollup).not.toHaveBeenCalled();
    expect(mocks.enqueueProjectRecommendations).not.toHaveBeenCalled();
    expect(mocks.redisDel).toHaveBeenCalledWith("gsc-incremental-lock:101");
  });

  it("uses explicit catch-up startDate/endDate for GSC queries and downstream rollups", async () => {
    mocks.gscQuery.mockResolvedValue([]);

    await processGscIncremental(
      makeJob({
        startDate: "2026-07-01",
        endDate: "2026-07-19",
        triggeredBy: "manual-catchup",
      }),
    );

    expect(mocks.gscQuery).toHaveBeenCalledWith(
      "sc-domain:example.com",
      "daily",
      "2026-07-01",
      "2026-07-19",
      0,
      101,
    );
    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledWith(
      55,
      {
        startDate: "2026-07-01",
        endDate: "2026-07-19",
        propertyIds: [101],
      },
    );
    expect(mocks.unassignedKeywordDeriveAdd).toHaveBeenCalledWith(
      "unassigned-keyword-derive-101",
      expect.objectContaining({
        startDate: "2026-07-01",
        endDate: "2026-07-19",
      }),
    );
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2026-07-01",
        endDate: "2026-07-19",
      }),
    );
  });
});
