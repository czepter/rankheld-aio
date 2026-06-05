import { describe, expect, it, vi } from "vitest";

describe("worker task schedules", () => {
  it("lists configured schedules with next run timestamps", async () => {
    const { listWorkerTaskSchedules } =
      await import("../worker-task-schedules");

    const schedules = listWorkerTaskSchedules(
      new Date("2026-06-05T10:00:00.000Z"),
    );

    expect(schedules.map((schedule) => schedule.id)).toEqual([
      "daily-page-discovery",
      "weekly-rendering-detection",
      "monthly-cloud-cwv",
      "monthly-t2-derivation",
    ]);
    expect(schedules[0]).toMatchObject({
      id: "daily-page-discovery",
      cronExpression: "0 2 * * *",
      taskName: "daily-page-discovery",
    });
    expect(schedules[0]?.nextRunAt).toEqual(expect.any(String));
  });

  it("queues a manual daily page discovery run with audit events", async () => {
    const findMany = vi.fn(async () => [
      { id: 1, gscConnection: { id: 10 } },
      { id: 2, gscConnection: null },
    ]);
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("daily-page-discovery", {
      db: {
        query: {
          projectGscProperties: { findMany },
          projects: { findMany: vi.fn() },
        },
      },
      queues: {
        pageDiscovery: { add },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "daily-page-discovery",
      queued: 1,
      skipped: 1,
    });
    expect(add).toHaveBeenCalledWith(
      "page-discovery-manual-1-1780783200000",
      {
        projectGscPropertyId: 1,
        discoverySources: ["gsc", "sitemap"],
        triggeredBy: "admin-manual",
      },
      {
        attempts: 2,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: true,
      },
    );
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        source: "admin",
        eventType: "scheduled",
        taskName: "daily-page-discovery",
        triggeredBy: "admin-manual",
        status: "running",
      }),
    );
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "admin",
        eventType: "queued",
        taskName: "page-discovery",
        queueName: "page-discovery",
        projectGscPropertyId: 1,
        status: "pending",
      }),
    );
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "completed",
        taskName: "daily-page-discovery",
        status: "success",
        summary: { queued: 1, skipped: 1 },
      }),
    );
  });

  it("does not queue manual jobs when the initial audit event cannot be persisted", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => false);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    await expect(
      triggerWorkerTaskSchedule("daily-page-discovery", {
        db: {
          query: {
            projectGscProperties: {
              findMany: vi.fn(async () => [
                { id: 1, gscConnection: { id: 10 } },
              ]),
            },
            projects: { findMany: vi.fn() },
          },
        },
        queues: {
          pageDiscovery: { add },
          renderingDetect: { add: vi.fn() },
          cwvScheduled: { add: vi.fn() },
          t2Derive: { add: vi.fn() },
        },
        recordAuditEvent,
      }),
    ).rejects.toThrow("Worker task audit event could not be persisted");

    expect(add).not.toHaveBeenCalled();
  });
});
