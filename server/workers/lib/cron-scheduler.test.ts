import { beforeEach, describe, expect, it, vi } from "vitest";

let cronPattern: string | null = null;
let cronCallback: (() => Promise<void>) | null = null;

const findPropertiesMock = vi.fn();
const pageDiscoveryAddMock = vi.fn();
const gscFreshnessProbeAddMock = vi.fn();
const gscIncrementalAddMock = vi.fn();
const recordWorkerTaskEventMock = vi.fn(async () => true);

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
    renderingDetect: { add: vi.fn() },
    cwvScheduled: { add: vi.fn() },
    t2Derive: { add: vi.fn() },
  },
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
