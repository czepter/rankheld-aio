import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  scheduleDailyPageDiscovery,
  scheduleGscFreshnessProbe,
} from "../cron-scheduler";

const mocks = vi.hoisted(() => {
  const noopLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  noopLogger.child.mockReturnValue(noopLogger);

  let capturedCallback: (() => Promise<void>) | null = null;

  class MockCron {
    constructor(
      _expr: string,
      optionsOrCallback: { timezone?: string } | (() => Promise<void>),
      maybeCallback?: () => Promise<void>,
    ) {
      capturedCallback =
        typeof optionsOrCallback === "function"
          ? optionsOrCallback
          : (maybeCallback ?? null);
    }
    stop() {}
  }

  return {
    noopLogger,
    MockCron,
    getCapturedCallback: () => capturedCallback,
    resetCapturedCallback: () => {
      capturedCallback = null;
    },
    listGscPropertiesWithConnection: vi.fn(),
    gscFreshnessProbeAdd: vi.fn(async () => {}),
    pageDiscoveryAdd: vi.fn(async () => {}),
    recordWorkerTaskEvent: vi.fn(async () => {}),
  };
});

vi.mock("croner", () => ({
  Cron: mocks.MockCron,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => mocks.noopLogger,
}));
vi.mock("#server/services/scheduling/fanout", () => ({
  listAllProjects: vi.fn(),
  listBingSitesForSync: vi.fn(),
  listGaPropertiesForSync: vi.fn(),
  listGscPropertiesWithConnection: mocks.listGscPropertiesWithConnection,
}));
vi.mock("../../queues", () => ({
  queues: {
    gscFreshnessProbe: { add: mocks.gscFreshnessProbeAdd },
    pageDiscovery: { add: mocks.pageDiscoveryAdd },
  },
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/services/ai-visibility/gate", () => ({
  getAiVisibilityAccess: vi.fn(),
}));
vi.mock("#server/services/analytics/gate", () => ({
  gateOfSource: vi.fn(),
}));
vi.mock("#server/services/analytics/jobs", () => ({
  requeueGaBackfill: vi.fn(),
  shouldRequeueBackfill: vi.fn(),
}));
vi.mock("#server/services/admin/account-deletion-queue", () => ({
  enqueueStaleAccountDeletions: vi.fn(),
}));
vi.mock("#server/services/bing/prune", () => ({
  pruneAllAbandonedBingConnections: vi.fn(),
}));
vi.mock("#server/utils/bing-sync", () => ({
  enqueueBingSync: vi.fn(),
}));
vi.mock("#server/services/gsc/site-health-job", () => ({
  gscSiteHealthJobId: vi.fn(),
}));
vi.mock("#server/services/serp/catch-up", () => ({
  SERP_CATCH_UP_CRON: "30 5-20 * * *",
}));

describe("scheduleGscFreshnessProbe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetCapturedCallback();
  });

  it("skips properties without a connection or requiring reauth and queues healthy ones", async () => {
    mocks.listGscPropertiesWithConnection.mockResolvedValue([
      {
        id: 1,
        projectId: 10,
        gscConnection: { reauthRequiredAt: null },
      },
      {
        id: 2,
        projectId: 20,
        gscConnection: {
          reauthRequiredAt: new Date("2026-06-24T00:00:00.000Z"),
        },
      },
      {
        id: 3,
        projectId: 30,
        gscConnection: null,
      },
      {
        id: 4,
        projectId: 40,
        gscConnection: { reauthRequiredAt: null },
      },
    ]);

    await scheduleGscFreshnessProbe();
    const trigger = mocks.getCapturedCallback();
    expect(trigger).toBeTypeOf("function");

    await trigger!();

    expect(mocks.gscFreshnessProbeAdd).toHaveBeenCalledTimes(2);
    expect(mocks.gscFreshnessProbeAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-freshness-probe-cron-1-/),
      {
        projectGscPropertyId: 1,
        projectId: 10,
        triggeredBy: "three-hour-cron",
      },
      { priority: 5 },
    );
    expect(mocks.gscFreshnessProbeAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-freshness-probe-cron-4-/),
      {
        projectGscPropertyId: 4,
        projectId: 40,
        triggeredBy: "three-hour-cron",
      },
      { priority: 5 },
    );

    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "gsc-freshness-probe",
        status: "success",
        summary: { properties: 4, queued: 2, skipped: 2, failed: 0 },
      }),
    );
  });

  it("records enqueue failures under gsc-freshness-probe instead of gsc-incremental", async () => {
    mocks.listGscPropertiesWithConnection.mockResolvedValue([
      {
        id: 7,
        projectId: 70,
        gscConnection: { reauthRequiredAt: null },
      },
    ]);
    mocks.gscFreshnessProbeAdd.mockRejectedValueOnce(
      new Error("Redis unavailable"),
    );

    await scheduleGscFreshnessProbe();
    const trigger = mocks.getCapturedCallback();
    await trigger!();

    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "cron",
        eventType: "failed",
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        projectGscPropertyId: 7,
        status: "failure",
        errorMessage: "Redis unavailable",
      }),
    );
    expect(mocks.recordWorkerTaskEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({
        taskName: "gsc-incremental",
      }),
    );
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "gsc-freshness-probe",
        status: "failure",
        summary: { properties: 1, queued: 0, skipped: 0, failed: 1 },
      }),
    );
  });

  it("does not skip scheduleDailyPageDiscovery when reauthRequiredAt is set", async () => {
    mocks.listGscPropertiesWithConnection.mockResolvedValue([
      {
        id: 2,
        projectId: 20,
        gscConnection: {
          reauthRequiredAt: new Date("2026-06-24T00:00:00.000Z"),
        },
      },
    ]);

    await scheduleDailyPageDiscovery();
    const trigger = mocks.getCapturedCallback();
    await trigger!();

    expect(mocks.pageDiscoveryAdd).toHaveBeenCalledTimes(1);
    expect(mocks.pageDiscoveryAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^page-discovery-cron-2-/),
      {
        projectGscPropertyId: 2,
        discoverySources: ["gsc", "sitemap"],
        triggeredBy: "daily-cron",
      },
    );
  });
});
