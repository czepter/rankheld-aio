import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const listWorkerTaskSchedulesWithLastRunsMock = vi.fn(async () => [
  {
    id: "daily-page-discovery",
    label: "Daily page discovery",
    taskName: "daily-page-discovery",
    cronExpression: "0 2 * * *",
    nextRunAt: "2026-06-06T02:00:00.000Z",
    lastRun: {
      status: "partial",
      startedAt: "2026-06-05T13:25:21.000Z",
      finishedAt: "2026-06-05T13:25:21.000Z",
      eventType: "completed",
      triggeredBy: "admin-manual",
      durationMs: null,
      errorMessage: null,
      summary: {
        queued: 2,
        skipped: 0,
        succeeded: 1,
        failed: 1,
        running: 0,
      },
    },
  },
]);
const triggerWorkerTaskScheduleMock = vi.fn(async () => ({
  scheduleId: "daily-page-discovery",
  queued: 1,
  skipped: 0,
}));

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("#server/services/scheduling/worker-task-schedules", () => ({
  listWorkerTaskSchedulesWithLastRuns: listWorkerTaskSchedulesWithLastRunsMock,
  triggerWorkerTaskSchedule: triggerWorkerTaskScheduleMock,
}));

describe("admin worker task schedules API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  });

  it("returns configured schedules for admins", async () => {
    const handler = (await import("../worker-task-schedules.get")).default;

    const result = await handler({ headers: new Headers() } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      schedules: [
        {
          id: "daily-page-discovery",
          label: "Daily page discovery",
          taskName: "daily-page-discovery",
          cronExpression: "0 2 * * *",
          nextRunAt: "2026-06-06T02:00:00.000Z",
          lastRun: {
            status: "partial",
            startedAt: "2026-06-05T13:25:21.000Z",
            finishedAt: "2026-06-05T13:25:21.000Z",
            eventType: "completed",
            triggeredBy: "admin-manual",
            durationMs: null,
            errorMessage: null,
            summary: {
              queued: 2,
              skipped: 0,
              succeeded: 1,
              failed: 1,
              running: 0,
            },
          },
        },
      ],
    });
  });

  it("triggers a configured schedule manually for admins", async () => {
    vi.stubGlobal("getRouterParam", () => "daily-page-discovery");
    const handler = (await import("../worker-task-schedules/[id].post"))
      .default;

    const result = await handler({ headers: new Headers() } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(triggerWorkerTaskScheduleMock).toHaveBeenCalledWith(
      "daily-page-discovery",
    );
    expect(result).toEqual({
      scheduleId: "daily-page-discovery",
      queued: 1,
      skipped: 0,
    });
  });
});
