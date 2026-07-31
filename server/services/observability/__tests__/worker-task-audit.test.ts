import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureLogs } from "#server/test/log-capture";

const publishMock = vi.fn(async () => 1);
const insertEventMock = vi.fn(async () => undefined);

vi.mock("ioredis", () => ({
  Redis: class {
    publish = publishMock;
  },
}));

vi.mock("#server/repositories/worker-task-event.repo", () => ({
  insertEvent: insertEventMock,
}));

/**
 * Moved from server/utils/__tests__/worker-task-audit.test.ts alongside the
 * module (spec 5.1). The behaviour asserted is identical; what changed is the
 * seam. It used to thread a hand-rolled `{ insert: () => ({ values: () => ({
 * execute }) }) }` object through an `AuditDependencies` parameter that
 * production never passed — a query-builder shape reimplemented in the test,
 * which would keep passing even if the real insert stopped matching it. The
 * repository is that seam done properly.
 */
describe("worker task audit events", () => {
  beforeEach(() => {
    publishMock.mockClear();
    insertEventMock.mockClear();
    insertEventMock.mockResolvedValue(undefined);
  });

  it("writes normalized audit events", async () => {
    const { recordWorkerTaskEvent } = await import("../worker-task-audit");

    const result = await recordWorkerTaskEvent({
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
    });

    expect(result).toBe(true);
    // Every optional field lands as an explicit null rather than being
    // omitted: the columns are nullable, and a missing key would leave the
    // row's defaults in place instead of recording "not applicable".
    expect(insertEventMock).toHaveBeenCalledWith({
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

  it("defaults an omitted status to pending rather than leaving it unset", async () => {
    const { recordWorkerTaskEvent } = await import("../worker-task-audit");

    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-page-discovery",
    });

    expect(insertEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending" }),
    );
  });

  it("does not throw when audit persistence fails", async () => {
    // Load-bearing: this runs in the wrapper around every worker job, so an
    // audit write that throws would fail the job it exists to describe.
    const error = new Error("database unavailable");
    insertEventMock.mockRejectedValueOnce(error);
    // Was a console.error spy. The failure is now a structured line, so the
    // assertion is on the fields an operator would filter by rather than on
    // the prose that used to carry them.
    const logs = captureLogs();

    const { recordWorkerTaskEvent } = await import("../worker-task-audit");

    try {
      await expect(
        recordWorkerTaskEvent({
          source: "cron",
          eventType: "scheduled",
          taskName: "daily-page-discovery",
          status: "failure",
          errorMessage: "boom",
        }),
      ).resolves.toBe(false);

      expect(logs.at("error")).toMatchObject([
        {
          component: "workerTaskAudit",
          msg: "failed to persist a worker task audit event",
          err: { message: "database unavailable" },
        },
      ]);
    } finally {
      logs.restore();
    }
  });
});
