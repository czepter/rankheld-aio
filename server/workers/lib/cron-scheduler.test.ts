import { beforeEach, describe, expect, it, vi } from "vitest";

let cronPattern: string | null = null;
let cronCallback: (() => Promise<void>) | null = null;

const findPropertiesMock = vi.fn();
const pageDiscoveryAddMock = vi.fn();
const gscIncrementalAddMock = vi.fn();
const recordWorkerTaskEventMock = vi.fn(async () => true);

vi.mock("croner", () => ({
  Cron: class {
    constructor(pattern: string, callback: () => Promise<void>) {
      cronPattern = pattern;
      cronCallback = callback;
    }
  },
}));

vi.mock("#server/db", () => ({
  db: {
    query: {
      projectGscProperties: {
        findMany: findPropertiesMock,
      },
      projects: {
        findMany: vi.fn(async () => []),
      },
    },
  },
}));

vi.mock("../queues", () => ({
  queues: {
    gscIncremental: {
      add: gscIncrementalAddMock,
    },
    pageDiscovery: {
      add: pageDiscoveryAddMock,
    },
    renderingDetect: { add: vi.fn() },
    cwvScheduled: { add: vi.fn() },
    t2Derive: { add: vi.fn() },
  },
}));

vi.mock("#server/utils/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

describe("cron scheduler audit events", () => {
  beforeEach(() => {
    cronPattern = null;
    cronCallback = null;
    vi.clearAllMocks();
    findPropertiesMock.mockResolvedValue([
      { id: 10, projectId: 100, gscConnection: { id: 1 } },
      { id: 11, projectId: 101, gscConnection: null },
    ]);
    pageDiscoveryAddMock.mockResolvedValue(undefined);
    gscIncrementalAddMock.mockResolvedValue(undefined);
  });

  it("records daily page discovery cron trigger and queued jobs", async () => {
    const { scheduleDailyPageDiscovery } = await import("./cron-scheduler");

    await scheduleDailyPageDiscovery();
    await cronCallback?.();

    expect(cronPattern).toBe("0 2 * * *");
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(1, {
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-page-discovery",
      cronExpression: "0 2 * * *",
      triggeredBy: "daily-cron",
      status: "running",
    });
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "cron",
        eventType: "queued",
        taskName: "page-discovery",
        queueName: "page-discovery",
        triggeredBy: "daily-cron",
        projectGscPropertyId: 10,
        status: "pending",
      }),
    );
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "cron",
        eventType: "completed",
        taskName: "daily-page-discovery",
        cronExpression: "0 2 * * *",
        triggeredBy: "daily-cron",
        status: "success",
        summary: { properties: 2, queued: 1, skipped: 1 },
      }),
    );
  });

  it("records daily GSC sync cron trigger and queued jobs", async () => {
    const { scheduleDailyGscSync } = await import("./cron-scheduler");

    await scheduleDailyGscSync();
    await cronCallback?.();

    expect(cronPattern).toBe("0 1 * * *");
    expect(gscIncrementalAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-incremental-cron-10-/),
      {
        projectGscPropertyId: 10,
        projectId: 100,
        triggeredBy: "daily-cron",
      },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        priority: 5,
      },
    );
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(1, {
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-gsc-sync",
      cronExpression: "0 1 * * *",
      triggeredBy: "daily-cron",
      status: "running",
    });
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "cron",
        eventType: "queued",
        taskName: "gsc-incremental",
        queueName: "gsc-incremental",
        triggeredBy: "daily-cron",
        projectId: 100,
        projectGscPropertyId: 10,
        status: "pending",
      }),
    );
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "cron",
        eventType: "completed",
        taskName: "daily-gsc-sync",
        cronExpression: "0 1 * * *",
        triggeredBy: "daily-cron",
        status: "success",
        summary: { properties: 2, queued: 1, skipped: 1 },
      }),
    );
  });
});
