import { beforeEach, describe, expect, it, vi } from "vitest";

const publishMock = vi.fn(async () => 1);

vi.mock("ioredis", () => ({
  Redis: class {
    publish = publishMock;
  },
}));

describe("worker task audit events", () => {
  beforeEach(() => {
    publishMock.mockClear();
  });

  it("writes normalized audit events to the configured table", async () => {
    const execute = vi.fn(async () => undefined);
    const values = vi.fn(() => ({ execute }));
    const insert = vi.fn(() => ({ values }));
    const database = { insert };
    const table = { _: "worker_task_events" };

    const { recordWorkerTaskEvent } = await import("../worker-task-audit");

    const result = await recordWorkerTaskEvent(
      {
        source: "queue",
        eventType: "completed",
        taskName: "page-status-check",
        queueName: "page-status-check",
        jobId: "page-status-check-10",
        projectId: 1,
        pageId: 10,
        status: "success",
        durationMs: 123,
        attempts: 2,
        summary: { statusCode: 200 },
      },
      { db: database, table },
    );

    expect(result).toBe(true);
    expect(insert).toHaveBeenCalledWith(table);
    expect(values).toHaveBeenCalledWith({
      source: "queue",
      eventType: "completed",
      taskName: "page-status-check",
      queueName: "page-status-check",
      jobId: "page-status-check-10",
      cronExpression: null,
      triggeredBy: null,
      projectId: 1,
      projectGscPropertyId: null,
      pageId: 10,
      status: "success",
      durationMs: 123,
      attempts: 2,
      summary: { statusCode: 200 },
      errorMessage: null,
    });
    expect(publishMock).toHaveBeenCalledWith(
      "admin:worker-task-events",
      expect.stringContaining('"taskName":"page-status-check"'),
    );
  });

  it("does not throw when audit persistence fails", async () => {
    const error = new Error("database unavailable");
    const database = {
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          execute: vi.fn(async () => {
            throw error;
          }),
        })),
      })),
    };
    const table = { _: "worker_task_events" };
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const { recordWorkerTaskEvent } = await import("../worker-task-audit");

    await expect(
      recordWorkerTaskEvent(
        {
          source: "cron",
          eventType: "scheduled",
          taskName: "daily-page-discovery",
          status: "failure",
          errorMessage: "boom",
        },
        { db: database, table },
      ),
    ).resolves.toBe(false);

    expect(consoleError).toHaveBeenCalledWith(
      "[WorkerTaskAudit] Failed to persist audit event:",
      error,
    );

    consoleError.mockRestore();
  });
});
