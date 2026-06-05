import { describe, expect, it, vi } from "vitest";
import { enqueueAdminPageStatusChecks } from "../admin-page-status-checks";

describe("enqueueAdminPageStatusChecks", () => {
  it("queues base page status checks for existing pages", async () => {
    const queue = {
      add: vi.fn(async () => undefined),
    };
    const recordAuditEvent = vi.fn(async () => true);

    const result = await enqueueAdminPageStatusChecks(
      [
        { id: 10, projectId: 1 },
        { id: 11, projectId: 1 },
      ],
      queue,
      recordAuditEvent,
    );

    expect(result).toEqual({ queuedPages: 2 });
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenNthCalledWith(
      1,
      "page-status-check-10",
      { pageId: 10, projectId: 1 },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      },
    );
    expect(queue.add).toHaveBeenNthCalledWith(
      2,
      "page-status-check-11",
      { pageId: 11, projectId: 1 },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      },
    );
    expect(recordAuditEvent).toHaveBeenCalledTimes(2);
    expect(recordAuditEvent).toHaveBeenNthCalledWith(1, {
      source: "admin",
      eventType: "queued",
      taskName: "page-status-check",
      queueName: "page-status-check",
      jobId: "page-status-check-10",
      triggeredBy: "admin",
      projectId: 1,
      pageId: 10,
      status: "pending",
    });
    expect(recordAuditEvent).toHaveBeenNthCalledWith(2, {
      source: "admin",
      eventType: "queued",
      taskName: "page-status-check",
      queueName: "page-status-check",
      jobId: "page-status-check-11",
      triggeredBy: "admin",
      projectId: 1,
      pageId: 11,
      status: "pending",
    });
  });
});
