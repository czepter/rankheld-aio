import { beforeEach, describe, expect, it, vi } from "vitest";

import { scheduleMonthlyCloudCwv } from "../cron-scheduler";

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
    listAllProjects: vi.fn(),
    cwvScheduledAdd: vi.fn(async () => {}),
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
  listAllProjects: mocks.listAllProjects,
  listBingSitesForSync: vi.fn(),
  listGaPropertiesForSync: vi.fn(),
  listGscPropertiesWithConnection: vi.fn(),
}));
vi.mock("../../queues", () => ({
  queues: {
    cwvScheduled: { add: mocks.cwvScheduledAdd },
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

describe("scheduleMonthlyCloudCwv", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetCapturedCallback();
  });

  it("skips projects with cwvEnabled: false and records the skipped count", async () => {
    mocks.listAllProjects.mockResolvedValue([
      { id: 1, cwvEnabled: true },
      { id: 2, cwvEnabled: false },
      { id: 3, cwvEnabled: true },
    ]);

    await scheduleMonthlyCloudCwv();
    const trigger = mocks.getCapturedCallback();
    expect(trigger).toBeTypeOf("function");

    await trigger!();

    expect(mocks.cwvScheduledAdd).toHaveBeenCalledTimes(2);
    expect(mocks.cwvScheduledAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^cwv-scheduled-cron-1-/),
      { projectId: 1, triggeredBy: "monthly-cron" },
    );
    expect(mocks.cwvScheduledAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^cwv-scheduled-cron-3-/),
      { projectId: 3, triggeredBy: "monthly-cron" },
    );

    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "monthly-cloud-cwv",
        status: "success",
        summary: { projects: 3, queued: 2, skipped: 1, failed: 0 },
      }),
    );
  });
});
