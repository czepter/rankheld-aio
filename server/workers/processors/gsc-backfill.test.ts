/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscLevel } from "~~/shared/types/gsc";

const mocks = vi.hoisted(() => ({
  isBackfillJobSuperseded: vi.fn(),
  isFirstWindowSettled: vi.fn(),
  loadCompletedUnassignedBackfillLevels: vi.fn(),
  loadDoneWindows: vi.fn(),
  loadLevelsWithFirstWindowDone: vi.fn(),
  planOlderWindowFollowUps: vi.fn(),
  rowStarted: vi.fn(),
  rowProgress: vi.fn(),
  rowCompleted: vi.fn(),
  rowDeferred: vi.fn(),
  rowRetrying: vi.fn(),
  rowFailed: vi.fn(),
  loadGscPropertyForSync: vi.fn(),
  markGscPropertySynced: vi.fn(),
  persistGscLevelRows: vi.fn(),
  gscQuery: vi.fn(),
  decryptToken: vi.fn(),
  publishProjectEvent: vi.fn(),
  refreshProjectKeywordQueriesForProject: vi.fn(),
  enqueueBrandRollup: vi.fn(),
  unassignedKeywordDeriveAdd: vi.fn(),
  pageDiscoveryAdd: vi.fn(),
  notifyGscAuthExpired: vi.fn(),
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({}),
}));

vi.mock("#server/services/gsc/backfill-sync", () => ({
  backfillRowWriter: () => ({
    started: mocks.rowStarted,
    progress: mocks.rowProgress,
    completed: mocks.rowCompleted,
    deferred: mocks.rowDeferred,
    retrying: mocks.rowRetrying,
    failed: mocks.rowFailed,
  }),
  isBackfillJobSuperseded: mocks.isBackfillJobSuperseded,
  isFirstWindowSettled: mocks.isFirstWindowSettled,
  loadCompletedUnassignedBackfillLevels:
    mocks.loadCompletedUnassignedBackfillLevels,
  loadDoneWindows: mocks.loadDoneWindows,
  loadLevelsWithFirstWindowDone: mocks.loadLevelsWithFirstWindowDone,
  planOlderWindowFollowUps: mocks.planOlderWindowFollowUps,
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

vi.mock("../lib/gsc-auth-expired-notification", () => ({
  notifyGscAuthExpired: mocks.notifyGscAuthExpired,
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
  createGscBackfillCompleteEvent: (
    pages: number,
    rows: number,
    level: string,
  ) => ({ type: "gsc-backfill-complete", pages, rows, level }),
  createErrorEvent: (message: string) => ({ type: "error", message }),
}));

vi.mock("../queues", () => ({
  queues: {
    unassignedKeywordDerive: { add: mocks.unassignedKeywordDeriveAdd },
    pageDiscovery: { add: mocks.pageDiscoveryAdd },
  },
}));

vi.mock("#server/services/gsc/keyword-queries-refresh", () => ({
  refreshProjectKeywordQueriesForProject:
    mocks.refreshProjectKeywordQueriesForProject,
}));

vi.mock("#server/services/gsc/brand-rollup-enqueue", () => ({
  enqueueBrandRollup: mocks.enqueueBrandRollup,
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

import { processGscBackfill } from "./gsc-backfill";

function makeJob(overrides: {
  level: GscLevel;
  window?: { index: number; count: number; startDate: string; endDate: string };
  syncJobId?: number;
}) {
  return {
    data: {
      projectGscPropertyId: 101,
      projectId: 55,
      syncJobId: overrides.syncJobId ?? 700,
      level: overrides.level,
      window: overrides.window ?? {
        index: 0,
        count: 2,
        startDate: "2026-04-01",
        endDate: "2099-01-01",
      },
    },
    token: "tok",
    opts: { attempts: 3 },
    attemptsMade: 0,
    timestamp: Date.now(),
    updateProgress: vi.fn(async () => undefined),
    updateData: vi.fn(async () => undefined),
    moveToDelayed: vi.fn(async () => undefined),
  };
}

describe("processGscBackfill keyword-queries refresh scoping", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      fn.mockReset();
    }
    mocks.isBackfillJobSuperseded.mockResolvedValue(false);
    mocks.isFirstWindowSettled.mockResolvedValue(true);
    mocks.loadDoneWindows.mockResolvedValue([]);
    mocks.loadLevelsWithFirstWindowDone.mockResolvedValue([]);
    mocks.loadCompletedUnassignedBackfillLevels.mockResolvedValue(new Set());
    mocks.planOlderWindowFollowUps.mockResolvedValue(null);
    mocks.rowStarted.mockResolvedValue(undefined);
    mocks.rowProgress.mockResolvedValue(50);
    mocks.rowCompleted.mockResolvedValue({ levelRows: null });
    mocks.loadGscPropertyForSync.mockResolvedValue({
      id: 101,
      propertyUrl: "sc-domain:example.com",
      backfillMonths: 6,
      gscConnection: {
        accessTokenEncrypted: "enc-access",
        refreshTokenEncrypted: "enc-refresh",
        googleAccountEmail: "owner@example.com",
      },
    });
    mocks.decryptToken.mockResolvedValue("token");
    mocks.gscQuery.mockResolvedValue([]);
    mocks.persistGscLevelRows.mockResolvedValue(undefined);
    mocks.markGscPropertySynced.mockResolvedValue(undefined);
    mocks.publishProjectEvent.mockResolvedValue(undefined);
    mocks.refreshProjectKeywordQueriesForProject.mockResolvedValue({
      upsertedCount: 0,
    });
    mocks.enqueueBrandRollup.mockResolvedValue(undefined);
    mocks.unassignedKeywordDeriveAdd.mockResolvedValue(undefined);
    mocks.pageDiscoveryAdd.mockResolvedValue(undefined);
  });

  it("refreshes keyword queries with bounded range and enqueues brand rollup on daily_query first window", async () => {
    await processGscBackfill(makeJob({ level: "daily_query" }));

    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledWith(
      55,
      {
        startDate: "2026-04-01",
        endDate: "2099-01-01",
        propertyIds: [101],
      },
    );
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledWith({
      projectId: 55,
      projectGscPropertyId: 101,
      startDate: "2026-04-01",
      endDate: "2099-01-01",
      triggeredBy: "gsc-backfill",
    });
  });

  it("refreshes keyword queries with bounded range and skips brand rollup on daily_query_page first window", async () => {
    await processGscBackfill(makeJob({ level: "daily_query_page" }));

    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledWith(
      55,
      {
        startDate: "2026-04-01",
        endDate: "2099-01-01",
        propertyIds: [101],
      },
    );
    expect(mocks.enqueueBrandRollup).not.toHaveBeenCalled();
  });

  it("skips keyword-queries refresh on daily_query_country while STILL enqueuing brand rollup", async () => {
    await processGscBackfill(makeJob({ level: "daily_query_country" }));

    expect(mocks.refreshProjectKeywordQueriesForProject).not.toHaveBeenCalled();
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledWith({
      projectId: 55,
      projectGscPropertyId: 101,
      startDate: "2026-04-01",
      endDate: "2099-01-01",
      triggeredBy: "gsc-backfill",
    });
  });

  it("passes plan.brandRange and propertyIds to keyword-queries refresh in older window follow-ups", async () => {
    mocks.planOlderWindowFollowUps.mockResolvedValueOnce({
      brandRange: { startDate: "2025-10-01", endDate: "2026-03-31" },
      deriveRanges: [{ startDate: "2025-10-01", endDate: "2026-03-31" }],
    });

    await processGscBackfill(
      makeJob({
        level: "daily_query_country",
        window: {
          index: 1,
          count: 2,
          startDate: "2025-10-01",
          endDate: "2026-03-31",
        },
      }),
    );

    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.refreshProjectKeywordQueriesForProject).toHaveBeenCalledWith(
      55,
      {
        startDate: "2025-10-01",
        endDate: "2026-03-31",
        propertyIds: [101],
      },
    );
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueBrandRollup).toHaveBeenCalledWith({
      projectId: 55,
      projectGscPropertyId: 101,
      startDate: "2025-10-01",
      endDate: "2026-03-31",
      triggeredBy: "gsc-backfill",
    });
  });
});
