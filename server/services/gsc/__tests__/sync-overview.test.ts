/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncJobRow } from "#server/repositories/sync-job.repo";
import type { LevelCoverageRow } from "#server/repositories/gsc-sync.repo";
import type { GscLevel } from "~~/shared/types/gsc";

const PROJECT_ID = 101;
const PROJECT_CUID = "proj_gsc_overview";
const USER_ID = "user_gsc_overview";
const PROPERTY_ID = 505;
const CONNECTION_ID = 707;

const EXPECTED_LEVEL_ORDER: GscLevel[] = [
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
];

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  gscPropertyFindAllByProjectId: vi.fn(),
  gscConnectionFindByIdsForUser: vi.fn(),
  syncEventListGscScopedByProjectPaged: vi.fn(),
  gscSyncBackfillCoverageByProperty: vi.fn(),
  syncJobLatestPerKindByPropertyId: vi.fn(),
  syncJobAllByPropertyIdDesc: vi.fn(),
  syncJobLatestByPropertyAndKind: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findAllByProjectId: mocks.gscPropertyFindAllByProjectId,
}));

vi.mock("#server/repositories/gsc-connection.repo", () => ({
  findByIdsForUser: mocks.gscConnectionFindByIdsForUser,
}));

vi.mock("#server/repositories/sync-event.repo", () => ({
  listGscScopedByProjectPaged: mocks.syncEventListGscScopedByProjectPaged,
}));

vi.mock("#server/repositories/gsc-sync.repo", () => ({
  backfillCoverageByProperty: mocks.gscSyncBackfillCoverageByProperty,
}));

vi.mock("#server/repositories/sync-job.repo", () => ({
  latestPerKindByPropertyId: mocks.syncJobLatestPerKindByPropertyId,
  allByPropertyIdDesc: mocks.syncJobAllByPropertyIdDesc,
  latestByPropertyAndKind: mocks.syncJobLatestByPropertyAndKind,
}));

vi.mock("#server/utils/gsc-sync", () => ({
  enqueueGscIncremental: vi.fn(),
  GSC_BACKFILL_LEVELS: [
    "daily",
    "daily_query",
    "daily_page",
    "daily_query_page",
    "daily_country",
    "daily_query_country",
    "daily_page_country",
  ],
}));

vi.mock("#server/services/events/project-events", () => ({
  createProgressEvent: vi.fn(),
  publishProjectEvent: vi.fn(),
}));

import { getProjectGscSyncOverview } from "#server/services/gsc/sync-overview";

function makeSyncJob(
  overrides: Partial<SyncJobRow> & { id: number; kind: string; status: string },
): SyncJobRow {
  const now = new Date("2026-06-25T10:00:00.000Z");
  return {
    cuid: `job_${overrides.id}`,
    projectId: PROJECT_ID,
    projectGscPropertyId: PROPERTY_ID,
    startedAt: now,
    completedAt: null,
    errorMessage: null,
    payload: null,
    bullJobId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeEmptyCoverage(): LevelCoverageRow[] {
  return EXPECTED_LEVEL_ORDER.map((level) => ({
    level,
    rowsSynced: 0,
    firstDate: null,
    lastDate: null,
  }));
}

/** Simulates Postgres executing:
 * SELECT * FROM (
 *   SELECT DISTINCT ON (kind) * FROM sync_jobs
 *   WHERE project_gsc_property_id = $1
 *   ORDER BY kind, id DESC
 * ) latest
 * ORDER BY id DESC
 */
function simulateDistinctOnOuterIdDesc(allRows: SyncJobRow[]): SyncJobRow[] {
  const byKind = new Map<string, SyncJobRow>();
  const sortedForDistinct = [...allRows].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
    return b.id - a.id;
  });
  for (const row of sortedForDistinct) {
    if (!byKind.has(row.kind)) {
      byKind.set(row.kind, row);
    }
  }
  return [...byKind.values()].sort((a, b) => b.id - a.id);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("getProjectGscSyncOverview", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
    });
    mocks.gscPropertyFindAllByProjectId.mockResolvedValue([
      {
        id: PROPERTY_ID,
        cuid: "prop_gsc_1",
        projectId: PROJECT_ID,
        gscConnectionId: CONNECTION_ID,
        propertyUrl: "sc-domain:example.com",
        propertyType: "domain",
        backfillMonths: 3,
        lastSyncStatus: "running",
      },
    ]);
    mocks.gscConnectionFindByIdsForUser.mockResolvedValue([
      {
        id: CONNECTION_ID,
        googleAccountEmail: "owner@example.com",
        reauthRequiredAt: null,
      },
    ]);
    mocks.syncEventListGscScopedByProjectPaged.mockResolvedValue([]);
    mocks.gscSyncBackfillCoverageByProperty.mockResolvedValue(
      makeEmptyCoverage(),
    );
    mocks.syncJobLatestPerKindByPropertyId.mockResolvedValue([]);
  });

  it("breaks ties in favor of higher-id gsc-backfill:daily over older bare daily and derives latestIncrementalJob from the single DISTINCT ON query", async () => {
    const fullHistory: SyncJobRow[] = [
      // Legacy bare "daily" (lower id = 10) vs newer "gsc-backfill:daily" (higher id = 20)
      makeSyncJob({
        id: 10,
        kind: "daily",
        status: "completed",
        payload: { level: "daily", percentComplete: 100 },
        updatedAt: new Date("2026-06-20T10:00:00.000Z"),
      }),
      makeSyncJob({
        id: 5,
        kind: "gsc-backfill:daily",
        status: "failed",
        payload: { level: "daily", percentComplete: 12 },
      }),
      makeSyncJob({
        id: 20,
        kind: "gsc-backfill:daily",
        status: "running",
        payload: { level: "daily", percentComplete: 64 },
        updatedAt: new Date("2026-06-25T11:00:00.000Z"),
      }),
      // Legacy bare "daily_query" that is newer than an older prefixed row
      makeSyncJob({
        id: 8,
        kind: "gsc-backfill:daily_query",
        status: "failed",
        payload: { level: "daily_query", percentComplete: 5 },
      }),
      makeSyncJob({
        id: 18,
        kind: "daily_query",
        status: "completed",
        payload: { level: "daily_query", percentComplete: 100 },
      }),
      // Multiple gsc-incremental rows: older failed (id=15), newest running (id=30)
      makeSyncJob({
        id: 15,
        kind: "gsc-incremental",
        status: "failed",
        payload: { windowDays: 5, percentComplete: 10 },
      }),
      makeSyncJob({
        id: 30,
        kind: "gsc-incremental",
        status: "running",
        payload: { windowDays: 5, percentComplete: 42 },
      }),
    ];

    const distinctRows = simulateDistinctOnOuterIdDesc(fullHistory);
    // Distinct kinds: gsc-incremental (30), gsc-backfill:daily (20), daily_query (18), daily (10), gsc-backfill:daily_query (8)
    expect(distinctRows.map((r) => [r.id, r.kind])).toEqual([
      [30, "gsc-incremental"],
      [20, "gsc-backfill:daily"],
      [18, "daily_query"],
      [10, "daily"],
      [8, "gsc-backfill:daily_query"],
    ]);

    mocks.syncJobLatestPerKindByPropertyId.mockResolvedValue(distinctRows);

    const overview = await getProjectGscSyncOverview({
      projectCuid: PROJECT_CUID,
      userId: USER_ID,
      quotaStatusForEmail: async () => ({
        allowed: true,
        remaining: 990,
        resetAt: 1_800_000_000,
      }),
    });

    // Exactly 1 sync_jobs query (latestPerKindByPropertyId); 0 calls to legacy queries.
    expect(mocks.syncJobLatestPerKindByPropertyId).toHaveBeenCalledTimes(1);
    expect(mocks.syncJobLatestPerKindByPropertyId).toHaveBeenCalledWith(
      PROPERTY_ID,
    );
    expect(mocks.syncJobAllByPropertyIdDesc).not.toHaveBeenCalled();
    expect(mocks.syncJobLatestByPropertyAndKind).not.toHaveBeenCalled();

    // Exact GSC_LEVEL_TABLES order preserved
    expect(overview.backfill.levels.map((l) => l.level)).toEqual(
      EXPECTED_LEVEL_ORDER,
    );

    // Higher-id "gsc-backfill:daily" (id=20, running, 64%) beat lower-id bare "daily" (id=10, completed, 100%)
    expect(overview.backfill.levels[0]).toEqual(
      expect.objectContaining({
        level: "daily",
        status: "running",
        percentComplete: 64,
        lastActivityAt: "2026-06-25T11:00:00.000Z",
      }),
    );

    // Higher-id bare "daily_query" (id=18, completed, 100%) beat lower-id "gsc-backfill:daily_query" (id=8, failed)
    expect(overview.backfill.levels[1]).toEqual(
      expect.objectContaining({
        level: "daily_query",
        status: "completed",
        percentComplete: 100,
      }),
    );

    // latestIncrementalJob (id=30, running, 42%) came from the same single query
    expect(overview.backfill.status).toBe("running");
    expect(overview.backfill.currentLevel).toBeNull();
    expect(overview.backfill.percentComplete).toBe(42);
  });

  it("runs quota, sync events, backfill coverage, and latestPerKindByPropertyId in a single parallel wave after connections (8 -> 4 sequential waves)", async () => {
    const waveLog: string[] = [];

    const quotaGate = deferred<{
      allowed: boolean;
      remaining: number;
      resetAt: number;
    }>();
    const eventsGate = deferred<never[]>();
    const coverageGate = deferred<LevelCoverageRow[]>();
    const syncJobsGate = deferred<SyncJobRow[]>();

    mocks.requireProjectAccess.mockImplementation(async () => {
      waveLog.push("1:access");
      return { id: PROJECT_ID, cuid: PROJECT_CUID };
    });
    mocks.gscPropertyFindAllByProjectId.mockImplementation(async () => {
      waveLog.push("2:properties");
      return [
        {
          id: PROPERTY_ID,
          cuid: "prop_gsc_1",
          projectId: PROJECT_ID,
          gscConnectionId: CONNECTION_ID,
          propertyUrl: "sc-domain:example.com",
          propertyType: "domain",
          backfillMonths: 3,
          lastSyncStatus: "not-started",
        },
      ];
    });
    mocks.gscConnectionFindByIdsForUser.mockImplementation(async () => {
      waveLog.push("3:connections");
      return [
        {
          id: CONNECTION_ID,
          googleAccountEmail: "owner@example.com",
          reauthRequiredAt: null,
        },
      ];
    });

    const quotaStatusForEmail = vi.fn(() => {
      waveLog.push("4:quota");
      return quotaGate.promise;
    });
    mocks.syncEventListGscScopedByProjectPaged.mockImplementation(() => {
      waveLog.push("4:events");
      return eventsGate.promise;
    });
    mocks.gscSyncBackfillCoverageByProperty.mockImplementation(() => {
      waveLog.push("4:coverage");
      return coverageGate.promise;
    });
    mocks.syncJobLatestPerKindByPropertyId.mockImplementation(() => {
      waveLog.push("4:sync_jobs");
      return syncJobsGate.promise;
    });

    const overviewPromise = getProjectGscSyncOverview({
      projectCuid: PROJECT_CUID,
      userId: USER_ID,
      quotaStatusForEmail,
    });

    // Flush microtasks for waves 1 -> 2 -> 3 -> start of wave 4
    await vi.waitFor(() => {
      expect(waveLog).toHaveLength(7);
    });

    // Waves 1..3 completed in order, and ALL FOUR reads in wave 4 started
    // concurrently before ANY of their promises resolved.
    expect(waveLog.slice(0, 3)).toEqual([
      "1:access",
      "2:properties",
      "3:connections",
    ]);
    expect(new Set(waveLog.slice(3))).toEqual(
      new Set(["4:quota", "4:events", "4:coverage", "4:sync_jobs"]),
    );

    // Resolve all 4 wave-4 reads and verify overview completes cleanly
    quotaGate.resolve({
      allowed: true,
      remaining: 999,
      resetAt: 1_800_000_000,
    });
    eventsGate.resolve([]);
    coverageGate.resolve(makeEmptyCoverage());
    syncJobsGate.resolve([]);

    const overview = await overviewPromise;
    expect(overview.projectId).toBe(PROJECT_ID);
    expect(overview.quota?.remaining).toBe(999);
    expect(overview.backfill.levels.map((l) => l.level)).toEqual(
      EXPECTED_LEVEL_ORDER,
    );
    expect(mocks.syncJobAllByPropertyIdDesc).not.toHaveBeenCalled();
    expect(mocks.syncJobLatestByPropertyAndKind).not.toHaveBeenCalled();
  });

  it("handles a project with no connected GSC property without querying sync_jobs or coverage", async () => {
    mocks.gscPropertyFindAllByProjectId.mockResolvedValue([]);

    const quotaStatusForEmail = vi.fn();
    const overview = await getProjectGscSyncOverview({
      projectCuid: PROJECT_CUID,
      userId: USER_ID,
      quotaStatusForEmail,
    });

    expect(overview.property).toBeNull();
    expect(overview.quota).toBeNull();
    expect(overview.backfill.status).toBe("not-connected");
    expect(overview.backfill.levels).toEqual([]);
    expect(mocks.gscConnectionFindByIdsForUser).not.toHaveBeenCalled();
    expect(quotaStatusForEmail).not.toHaveBeenCalled();
    expect(mocks.gscSyncBackfillCoverageByProperty).not.toHaveBeenCalled();
    expect(mocks.syncJobLatestPerKindByPropertyId).not.toHaveBeenCalled();
    expect(mocks.syncJobAllByPropertyIdDesc).not.toHaveBeenCalled();
    expect(mocks.syncJobLatestByPropertyAndKind).not.toHaveBeenCalled();
  });
});
