/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const serpEnqueue = {
  getJobCounts: vi
    .fn()
    .mockResolvedValue({
      waiting: 2,
      active: 1,
      completed: 10,
      failed: 3,
      delayed: 0,
      paused: 0,
    }),
  getFailed: vi
    .fn()
    .mockResolvedValue([
      {
        id: "j1",
        name: "unit",
        failedReason: "boom",
        attemptsMade: 2,
        timestamp: 1,
        data: { a: 1 },
      },
    ]),
  getJob: vi
    .fn()
    .mockResolvedValue({ retry: vi.fn().mockResolvedValue(undefined) }),
  drain: vi.fn().mockResolvedValue(undefined),
};
vi.mock("#server/workers/queues", () => ({ queues: { serpEnqueue } }));

import {
  adminListQueuesDef,
  adminInspectFailedJobsDef,
  adminRetryFailedJobsDef,
  adminDrainQueueDef,
} from "../queues";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("queue tools", () => {
  it("admin_list_queues returns per-queue counts", async () => {
    const out = (await adminListQueuesDef.run({ input: {}, ctx })) as {
      queues: unknown[];
    };
    expect(out.queues[0]).toEqual(
      expect.objectContaining({ queueName: "serpEnqueue", failed: 3 }),
    );
  });

  it("admin_inspect_failed_jobs returns failed job summaries", async () => {
    const out = (await adminInspectFailedJobsDef.run({
      input: { queueName: "serpEnqueue", start: 0, end: 20 },
      ctx,
    })) as { jobs: unknown[] };
    expect(out.jobs[0]).toEqual(
      expect.objectContaining({ id: "j1", failedReason: "boom" }),
    );
  });

  it("admin_retry_failed_jobs retries by id (destructive)", async () => {
    expect(adminRetryFailedJobsDef.destructive).toBe(true);
    const out = (await adminRetryFailedJobsDef.run({
      input: { queueName: "serpEnqueue", jobIds: ["j1"] },
      ctx,
    })) as { retried: number; truncated: boolean };
    expect(serpEnqueue.getJob).toHaveBeenCalledWith("j1");
    expect(out.retried).toBe(1);
    expect(out.truncated).toBe(false);
  });

  it("admin_retry_failed_jobs does not report truncation when getFailed returns exactly the cap", async () => {
    // BullMQ's getFailed(start, end) is inclusive on both ends: exactly
    // RETRY_ALL_CAP (1000) results back means there is no 1001st job sitting
    // just past the cap, so this is NOT truncation.
    const exactlyCapped = Array.from({ length: 1000 }, (_, i) => ({
      id: String(i),
    }));
    serpEnqueue.getFailed.mockResolvedValueOnce(exactlyCapped);
    serpEnqueue.getJob.mockResolvedValue({
      retry: vi.fn().mockResolvedValue(undefined),
    });
    const out = (await adminRetryFailedJobsDef.run({
      input: { queueName: "serpEnqueue" },
      ctx,
    })) as { retried: number; truncated: boolean };
    expect(serpEnqueue.getFailed).toHaveBeenCalledWith(0, 1000);
    expect(out.retried).toBe(1000);
    expect(out.truncated).toBe(false);
  });

  it("admin_retry_failed_jobs surfaces truncation when retry-all hits the cap", async () => {
    // getFailed(0, 1000) inclusive-range can return 1001 jobs; that 1001st
    // job is the real signal that there are more failed jobs than the cap.
    const overCapped = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i),
    }));
    serpEnqueue.getFailed.mockResolvedValueOnce(overCapped);
    serpEnqueue.getJob.mockResolvedValue({
      retry: vi.fn().mockResolvedValue(undefined),
    });
    const out = (await adminRetryFailedJobsDef.run({
      input: { queueName: "serpEnqueue" },
      ctx,
    })) as { retried: number; truncated: boolean };
    expect(serpEnqueue.getFailed).toHaveBeenCalledWith(0, 1000);
    expect(out.retried).toBe(1000);
    expect(out.truncated).toBe(true);
  });

  it("admin_drain_queue drains (destructive)", async () => {
    expect(adminDrainQueueDef.destructive).toBe(true);
    const out = (await adminDrainQueueDef.run({
      input: { queueName: "serpEnqueue" },
      ctx,
    })) as { drained: string };
    expect(serpEnqueue.drain).toHaveBeenCalled();
    expect(out.drained).toBe("serpEnqueue");
  });
});
