/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  insertEvent: vi.fn(async () => undefined),
  publish: vi.fn(async () => 1),
}));

vi.mock("#server/repositories/worker-task-event.repo", () => ({
  insertEvent: mocks.insertEvent,
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({
    publish: mocks.publish,
  }),
}));

import {
  isValidWorkerTaskEventStatus,
  recordWorkerTaskEvent,
  WORKER_TASK_EVENT_STATUSES,
  type WorkerTaskAuditEvent,
} from "#server/services/observability/worker-task-audit";

describe("worker-task-audit status validation (RANKH-191)", () => {
  beforeEach(() => {
    mocks.insertEvent.mockClear();
    mocks.publish.mockClear();
  });

  it.each(WORKER_TASK_EVENT_STATUSES)(
    "accepts valid status %s and persists the event",
    async (status) => {
      expect(isValidWorkerTaskEventStatus(status)).toBe(true);

      const ok = await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "daily-onpage-rollup",
        status,
      });

      expect(ok).toBe(true);
      expect(mocks.insertEvent).toHaveBeenCalledWith(
        expect.objectContaining({ status }),
      );
    },
  );

  it.each(["completed", "failed", "ok", "error", ""])(
    "rejects invalid status %j before touching the database",
    async (badStatus) => {
      expect(isValidWorkerTaskEventStatus(badStatus)).toBe(false);

      await expect(
        recordWorkerTaskEvent({
          source: "cron",
          eventType: "completed",
          taskName: "daily-onpage-rollup",
          status: badStatus as never,
        }),
      ).rejects.toThrow(RangeError);

      expect(mocks.insertEvent).not.toHaveBeenCalled();
    },
  );

  it("enforces valid statuses at compile time", () => {
    const valid: WorkerTaskAuditEvent = {
      source: "cron",
      eventType: "completed",
      taskName: "daily-onpage-rollup",
      status: "success",
    };
    expect(valid.status).toBe("success");

    const invalidCompleted: WorkerTaskAuditEvent = {
      source: "cron",
      eventType: "completed",
      taskName: "daily-onpage-rollup",
      // @ts-expect-error -- "completed" is not a valid WorkerTaskEventStatus
      status: "completed",
    };
    const invalidFailed: WorkerTaskAuditEvent = {
      source: "cron",
      eventType: "failed",
      taskName: "daily-onpage-rollup",
      // @ts-expect-error -- "failed" is not a valid WorkerTaskEventStatus
      status: "failed",
    };
    expect(invalidCompleted.taskName).toBe("daily-onpage-rollup");
    expect(invalidFailed.taskName).toBe("daily-onpage-rollup");
  });
});
