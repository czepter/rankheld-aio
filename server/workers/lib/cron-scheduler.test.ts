import { beforeEach, describe, expect, it, vi } from "vitest";

let cronPattern: string | null = null;
let cronCallback: (() => Promise<void>) | null = null;

const findPropertiesMock = vi.fn();
const pageDiscoveryAddMock = vi.fn();
const gscFreshnessProbeAddMock = vi.fn();
const gscIncrementalAddMock = vi.fn();
const recordWorkerTaskEventMock = vi.fn(async () => true);
const bingSyncAddMock = vi.fn();
const listBingSitesMock = vi.fn();
const pruneBingMock = vi.fn();

vi.mock("croner", () => ({
  Cron: function Cron(pattern: string, callback: () => Promise<void>) {
    cronPattern = pattern;
    cronCallback = callback;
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
    gscFreshnessProbe: {
      add: gscFreshnessProbeAddMock,
    },
    gscIncremental: {
      add: gscIncrementalAddMock,
    },
    pageDiscovery: {
      add: pageDiscoveryAddMock,
    },
    bingSync: { add: bingSyncAddMock },
    renderingDetect: { add: vi.fn() },
    cwvScheduled: { add: vi.fn() },
    t2Derive: { add: vi.fn() },
  },
}));

vi.mock("#server/repositories/bing-site.repo", () => ({
  listAllWithConnection: listBingSitesMock,
}));

vi.mock("#server/services/bing/prune", () => ({
  pruneAllAbandonedBingConnections: pruneBingMock,
}));

vi.mock("#server/services/observability/worker-task-audit", () => ({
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
    gscFreshnessProbeAddMock.mockResolvedValue(undefined);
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
        // RE-RECORDED (spec 3.3): the summary gained `failed`. An item that
        // threw while enqueueing used to appear in neither `queued` nor
        // `skipped` and the run still reported success, so a fan-out that
        // dropped half its work was indistinguishable from one that did not.
        summary: { properties: 2, queued: 1, skipped: 1, failed: 0 },
      }),
    );
  });

  it("records three-hour GSC freshness probe cron trigger and queued jobs", async () => {
    const { scheduleGscFreshnessProbe } = await import("./cron-scheduler");

    await scheduleGscFreshnessProbe();
    await cronCallback?.();

    expect(cronPattern).toBe("0 */3 * * *");
    expect(gscFreshnessProbeAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-freshness-probe-cron-10-/),
      {
        projectGscPropertyId: 10,
        projectId: 100,
        triggeredBy: "three-hour-cron",
      },
      // RE-RECORDED: retry + retention moved to the gsc-freshness-probe
      // queue's defaultJobOptions (server/workers/queues.ts). `priority` is
      // the only genuine per-call-site option left, so it is the only one
      // this call still passes.
      { priority: 5 },
    );
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(1, {
      source: "cron",
      eventType: "scheduled",
      taskName: "gsc-freshness-probe",
      cronExpression: "0 */3 * * *",
      triggeredBy: "three-hour-cron",
      status: "running",
    });
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "cron",
        eventType: "queued",
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        triggeredBy: "three-hour-cron",
        projectId: 100,
        projectGscPropertyId: 10,
        status: "pending",
      }),
    );
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "cron",
        eventType: "completed",
        taskName: "gsc-freshness-probe",
        cronExpression: "0 */3 * * *",
        triggeredBy: "three-hour-cron",
        status: "success",
        // RE-RECORDED (spec 3.3): the summary gained `failed`. An item that
        // threw while enqueueing used to appear in neither `queued` nor
        // `skipped` and the run still reported success, so a fan-out that
        // dropped half its work was indistinguishable from one that did not.
        summary: { properties: 2, queued: 1, skipped: 1, failed: 0 },
      }),
    );
  });
});

/**
 * The fan-out loops' per-item failure path. Before this, a property whose
 * enqueue threw produced only a `console.error`: it appeared in neither
 * `queued` nor `skipped`, the run's completion event still said
 * `status: "success"`, and the counts still added up — which is exactly what
 * made a fan-out silently dropping half its work indistinguishable from a
 * healthy one.
 */
describe("cron scheduler fan-out item failures", () => {
  beforeEach(() => {
    cronPattern = null;
    cronCallback = null;
    vi.clearAllMocks();
    findPropertiesMock.mockResolvedValue([
      { id: 10, projectId: 100, gscConnection: { id: 1 } },
      { id: 11, projectId: 101, gscConnection: { id: 2 } },
    ]);
    gscFreshnessProbeAddMock.mockResolvedValue(undefined);
    gscIncrementalAddMock.mockResolvedValue(undefined);
  });

  it("records a failed audit event per item and reports the run as failed", async () => {
    // Property 10 enqueues; property 11 throws.
    pageDiscoveryAddMock
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("redis connection lost"));

    const { scheduleDailyPageDiscovery } = await import("./cron-scheduler");
    await scheduleDailyPageDiscovery();
    await cronCallback?.();

    // One audit row naming the item that failed, with the reason on it.
    expect(recordWorkerTaskEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "failed",
        taskName: "page-discovery",
        projectGscPropertyId: 11,
        status: "failure",
        errorMessage: "redis connection lost",
      }),
    );

    // ...and the run itself does not claim success.
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "daily-page-discovery",
        status: "failure",
        summary: { properties: 2, queued: 1, skipped: 0, failed: 1 },
      }),
    );
  });

  it("still reports success when every item enqueues", async () => {
    pageDiscoveryAddMock.mockResolvedValue(undefined);

    const { scheduleDailyPageDiscovery } = await import("./cron-scheduler");
    await scheduleDailyPageDiscovery();
    await cronCallback?.();

    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: "success",
        summary: { properties: 2, queued: 2, skipped: 0, failed: 0 },
      }),
    );
  });
});

describe("Bing sync schedule", () => {
  beforeEach(() => {
    cronPattern = null;
    cronCallback = null;
    vi.clearAllMocks();
    pruneBingMock.mockResolvedValue(0);
    bingSyncAddMock.mockResolvedValue(undefined);
    listBingSitesMock.mockResolvedValue([
      {
        site: { id: 1, projectId: 100 },
        connection: { reauthRequiredAt: null },
      },
      {
        site: { id: 2, projectId: 101 },
        connection: { reauthRequiredAt: new Date() },
      },
      { site: { id: 3, projectId: 102 }, connection: null },
      {
        site: { id: 4, projectId: 103 },
        connection: { reauthRequiredAt: null },
      },
    ]);
  });

  it("runs at 04:15, in a slot no other schedule uses", async () => {
    const { scheduleBingSync, BING_SYNC_CRON } =
      await import("./cron-scheduler");
    await scheduleBingSync();

    expect(cronPattern).toBe("15 4 * * *");
    expect(BING_SYNC_CRON).toBe("15 4 * * *");
    const source = (await import("node:fs")).readFileSync(
      new URL("./cron-scheduler.ts", import.meta.url),
      "utf8",
    );
    expect(source.match(/= "15 4 \* \* \*"/g)).toHaveLength(1);
  });

  it("queues one job per usable site and skips the ones that need the user", async () => {
    const { scheduleBingSync } = await import("./cron-scheduler");
    await scheduleBingSync();
    await cronCallback?.();

    expect(pruneBingMock).toHaveBeenCalledTimes(1);
    expect(bingSyncAddMock).toHaveBeenCalledTimes(2);
    expect(bingSyncAddMock).toHaveBeenCalledWith(
      "1-sync",
      { projectId: 100, siteId: 1, trigger: "scheduled" },
      expect.objectContaining({ priority: 10 }),
    );
    expect(bingSyncAddMock.mock.calls.map((call) => call[2].jobId)).toEqual([
      expect.stringMatching(/^bing-sync-1-\d{8}$/),
      expect.stringMatching(/^bing-sync-4-\d{8}$/),
    ]);
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(1, {
      source: "cron",
      eventType: "scheduled",
      taskName: "bing-sync",
      cronExpression: "15 4 * * *",
      triggeredBy: "daily-cron",
      status: "running",
    });
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "bing-sync",
        status: "success",
        summary: { sites: 4, queued: 2, skipped: 2, failed: 0 },
      }),
    );
  });

  it("reports the run as failed when a site cannot be queued, and still queues the rest", async () => {
    bingSyncAddMock
      .mockRejectedValueOnce(new Error("redis connection lost"))
      .mockResolvedValueOnce(undefined);

    const { scheduleBingSync } = await import("./cron-scheduler");
    await scheduleBingSync();
    await cronCallback?.();

    expect(bingSyncAddMock).toHaveBeenCalledTimes(2);
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: "failure",
        summary: { sites: 4, queued: 1, skipped: 2, failed: 1 },
      }),
    );
  });

  it("still queues the syncs when pruning abandoned consents fails", async () => {
    pruneBingMock.mockRejectedValue(new Error("db down"));

    const { scheduleBingSync } = await import("./cron-scheduler");
    await scheduleBingSync();
    await cronCallback?.();

    expect(bingSyncAddMock).toHaveBeenCalledTimes(2);
  });

  it("records a failed run when the sites cannot be listed", async () => {
    listBingSitesMock.mockRejectedValue(new Error("db down"));

    const { scheduleBingSync } = await import("./cron-scheduler");
    await scheduleBingSync();
    await cronCallback?.();

    expect(bingSyncAddMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "failed",
        taskName: "bing-sync",
        errorMessage: "db down",
      }),
    );
  });
});
