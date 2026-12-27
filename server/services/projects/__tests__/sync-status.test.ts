/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscPropertyRow } from "#server/repositories/gsc-property.repo";
import type { LatestFetchedRow } from "#server/repositories/gsc-daily.repo";
import type { LatestCompletedSyncRow } from "#server/repositories/sync-job.repo";

const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");
const EXPECTED_CUTOFF = "2026-07-27";

const gscPropertyRepoMocks = vi.hoisted(() => ({
  findByProjectIds:
    vi.fn<(projectIds: number[]) => Promise<GscPropertyRow[]>>(),
}));

const syncJobRepoMocks = vi.hoisted(() => ({
  latestCompletedByPropertyIds:
    vi.fn<(propertyIds: number[]) => Promise<LatestCompletedSyncRow[]>>(),
}));

const gscDailyRepoMocks = vi.hoisted(() => ({
  latestFetchedAtByPropertyIds:
    vi.fn<
      (
        propertyIds: number[],
        sinceIsoDate: string,
      ) => Promise<LatestFetchedRow[]>
    >(),
}));

vi.mock("#server/repositories/gsc-property.repo", () => gscPropertyRepoMocks);
vi.mock("#server/repositories/sync-job.repo", () => syncJobRepoMocks);
vi.mock("#server/repositories/gsc-daily.repo", () => gscDailyRepoMocks);

import {
  getProjectSyncStatus,
  getProjectSyncStatuses,
  getProjectSyncStatusesForProperties,
  toDate,
} from "#server/services/projects/sync-status";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("project sync statuses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gscPropertyRepoMocks.findByProjectIds.mockResolvedValue([]);
    syncJobRepoMocks.latestCompletedByPropertyIds.mockResolvedValue([]);
    gscDailyRepoMocks.latestFetchedAtByPropertyIds.mockResolvedValue([]);
  });

  it("returns an empty map for empty projectIds without hitting repositories", async () => {
    const result = await getProjectSyncStatuses([], FIXED_NOW);

    expect(result.size).toBe(0);
    expect(gscPropertyRepoMocks.findByProjectIds).not.toHaveBeenCalled();
    expect(
      syncJobRepoMocks.latestCompletedByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(
      gscDailyRepoMocks.latestFetchedAtByPropertyIds,
    ).not.toHaveBeenCalled();
  });

  it("merges property, sync_job, and gsc_daily timestamps with newest-wins semantics", async () => {
    const t1 = new Date("2026-08-20T08:00:00.000Z");
    const t2 = new Date("2026-08-22T09:00:00.000Z");
    const t3 = new Date("2026-08-25T10:30:00.000Z");

    gscPropertyRepoMocks.findByProjectIds.mockResolvedValue([
      {
        id: 11,
        projectId: 1,
        propertyUrl: "sc-domain:alpha.example",
        lastSyncAt: t2,
        lastSyncStatus: "completed",
      },
      {
        id: 22,
        projectId: 2,
        propertyUrl: "https://beta.example/",
        lastSyncAt: null,
        lastSyncStatus: null,
      },
      {
        id: 33,
        projectId: 3,
        propertyUrl: "https://gamma.example/",
        lastSyncAt: new Date("invalid"),
        lastSyncStatus: "running",
      },
    ]);

    syncJobRepoMocks.latestCompletedByPropertyIds.mockResolvedValue([
      { projectId: 1, lastSyncAt: t1 },
      { projectId: 2, lastSyncAt: t2 },
    ]);

    gscDailyRepoMocks.latestFetchedAtByPropertyIds.mockResolvedValue([
      { projectId: 1, lastFetchedAt: t3 },
      { projectId: 3, lastFetchedAt: t1 },
    ]);

    const statuses = await getProjectSyncStatuses([1, 2, 3, 4], FIXED_NOW);

    expect(gscPropertyRepoMocks.findByProjectIds).toHaveBeenCalledTimes(1);
    expect(gscDailyRepoMocks.latestFetchedAtByPropertyIds).toHaveBeenCalledWith(
      [11, 22, 33],
      EXPECTED_CUTOFF,
    );

    expect(statuses.get(1)).toEqual({
      projectId: 1,
      gscProperty: "sc-domain:alpha.example",
      syncStatus: "completed",
      latestSyncAt: t3,
    });
    expect(statuses.get(2)).toEqual({
      projectId: 2,
      gscProperty: "https://beta.example/",
      syncStatus: "not-started",
      latestSyncAt: t2,
    });
    expect(statuses.get(3)).toEqual({
      projectId: 3,
      gscProperty: "https://gamma.example/",
      syncStatus: "running",
      latestSyncAt: t1,
    });
    expect(statuses.get(4)).toEqual({
      projectId: 4,
      gscProperty: null,
      syncStatus: null,
      latestSyncAt: null,
    });
  });

  it("parallelizes syncJobRepo and gscDailyRepo in Wave 2 (2 waves instead of 3)", async () => {
    const propsDeferred = deferred<GscPropertyRow[]>();
    const jobsDeferred = deferred<LatestCompletedSyncRow[]>();
    const dailyDeferred = deferred<LatestFetchedRow[]>();

    gscPropertyRepoMocks.findByProjectIds.mockReturnValue(
      propsDeferred.promise,
    );
    syncJobRepoMocks.latestCompletedByPropertyIds.mockReturnValue(
      jobsDeferred.promise,
    );
    gscDailyRepoMocks.latestFetchedAtByPropertyIds.mockReturnValue(
      dailyDeferred.promise,
    );

    const pending = getProjectSyncStatuses([1], FIXED_NOW);

    // Wave 1: only findByProjectIds is in flight.
    expect(gscPropertyRepoMocks.findByProjectIds).toHaveBeenCalledTimes(1);
    expect(
      syncJobRepoMocks.latestCompletedByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(
      gscDailyRepoMocks.latestFetchedAtByPropertyIds,
    ).not.toHaveBeenCalled();

    propsDeferred.resolve([
      {
        id: 101,
        projectId: 1,
        propertyUrl: "sc-domain:alpha.example",
        lastSyncAt: null,
        lastSyncStatus: "completed",
      },
    ]);

    // Flush microtasks for Wave 2 launch.
    await Promise.resolve();
    await Promise.resolve();

    // Wave 2: both syncJobRepo and gscDailyRepo started concurrently without waiting on each other.
    expect(syncJobRepoMocks.latestCompletedByPropertyIds).toHaveBeenCalledTimes(
      1,
    );
    expect(
      gscDailyRepoMocks.latestFetchedAtByPropertyIds,
    ).toHaveBeenCalledTimes(1);

    const latest = new Date("2026-08-25T00:00:00.000Z");
    jobsDeferred.resolve([{ projectId: 1, lastSyncAt: latest }]);
    dailyDeferred.resolve([]);

    const result = await pending;
    expect(result.get(1)?.latestSyncAt).toEqual(latest);
  });

  it("getProjectSyncStatusesForProperties skips findByProjectIds and routes only gsc_daily through runGscDaily", async () => {
    const properties: GscPropertyRow[] = [
      {
        id: 50,
        projectId: 10,
        propertyUrl: "sc-domain:preloaded.example",
        lastSyncAt: new Date("2026-08-20T00:00:00.000Z"),
        lastSyncStatus: "completed",
      },
    ];
    const runGscDaily = vi.fn(<T>(task: () => Promise<T>) => task());

    const statuses = await getProjectSyncStatusesForProperties(
      [10, 20],
      properties,
      FIXED_NOW,
      { runGscDaily },
    );

    expect(gscPropertyRepoMocks.findByProjectIds).not.toHaveBeenCalled();
    expect(runGscDaily).toHaveBeenCalledTimes(1);
    expect(syncJobRepoMocks.latestCompletedByPropertyIds).toHaveBeenCalledWith([
      50,
    ]);
    expect(gscDailyRepoMocks.latestFetchedAtByPropertyIds).toHaveBeenCalledWith(
      [50],
      EXPECTED_CUTOFF,
    );
    expect(statuses.get(10)?.gscProperty).toBe("sc-domain:preloaded.example");
    expect(statuses.get(20)?.gscProperty).toBeNull();
  });

  it("getProjectSyncStatus delegates to getProjectSyncStatuses for a single project", async () => {
    const status = await getProjectSyncStatus(99, FIXED_NOW);
    expect(status).toEqual({
      projectId: 99,
      gscProperty: null,
      syncStatus: null,
      latestSyncAt: null,
    });
    expect(toDate("not-a-date")).toBeNull();
  });
});
