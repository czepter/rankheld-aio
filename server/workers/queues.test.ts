import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureLogs, type LogCapture } from "#server/test/log-capture";

let capturedProcessor:
  | ((job: {
      id?: string;
      data: unknown;
      attemptsMade?: number;
    }) => Promise<unknown>)
  | null = null;

const recordWorkerTaskEventMock = vi.fn(async () => true);
const captureErrorMock = vi.hoisted(() => vi.fn());
const isJobTargetDeletedMock = vi.hoisted(() => vi.fn(async () => false));

vi.mock("#server/services/observability/job-target", () => ({
  isJobTargetDeleted: isJobTargetDeletedMock,
}));

vi.mock("#server/infra/sentry", () => ({ captureError: captureErrorMock }));

const constructedQueues: { name: string; opts: unknown }[] = [];

vi.mock("bullmq", () => ({
  DelayedError: class DelayedError extends Error {},
  Queue: class {
    name: string;

    constructor(name: string, opts: unknown) {
      this.name = name;
      constructedQueues.push({ name, opts });
    }
  },
  Worker: class {
    constructor(
      public queueName: string,
      processor: typeof capturedProcessor,
      public options: unknown,
    ) {
      capturedProcessor = processor;
    }
  },
}));

vi.mock("ioredis", () => ({
  Redis: function Redis() {},
}));

vi.mock("#server/utils/metrics", () => ({
  recordWorkerStart: vi.fn(async () => undefined),
  recordWorkerComplete: vi.fn(async () => undefined),
  recordWorkerFailure: vi.fn(async () => undefined),
}));

vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

/**
 * These are the assertions that used to be spread across ~21 `.add()` call
 * sites as a copy-pasted options literal — and that, being copy-pasted, had
 * drifted (attempts 2 vs 3, backoff 2000 vs 5000) and had never once included
 * `removeOnFail`. The point of moving the policy onto the queues is that a
 * property like "failed jobs are bounded" becomes something a test can state
 * about ALL of them at once, instead of something a reviewer has to notice
 * about each new `.add()`.
 */
describe("queue job option policy", () => {
  /** BullMQ retention bounds are `{ age?: seconds, count?: number }`. */
  function assertBounded(label: string, value: unknown) {
    // `true` is the trap: it looks like "yes, clean these up" and in fact
    // means "discard immediately", which for failures destroys the only
    // record of what went wrong.
    expect(value, `${label} must not be a boolean`).not.toBe(true);
    expect(value, `${label} must not be a boolean`).not.toBe(false);
    expect(value, `${label} must be set`).toBeTypeOf("object");

    const bound = value as { age?: unknown; count?: unknown };
    expect(
      bound.age,
      `${label}.age must be a positive number of seconds`,
    ).toBeTypeOf("number");
    expect(bound.age as number).toBeGreaterThan(0);
    expect(bound.count, `${label}.count must be a positive number`).toBeTypeOf(
      "number",
    );
    expect(bound.count as number).toBeGreaterThan(0);
  }

  it("bounds removeOnFail on every queue, so failures stay debuggable without growing forever", async () => {
    const { queueJobOptions } = await import("./queues");
    const entries = Object.entries(queueJobOptions);

    expect(entries.length).toBe(40);

    for (const [key, options] of entries) {
      assertBounded(`${key}.removeOnFail`, options.removeOnFail);
      assertBounded(`${key}.removeOnComplete`, options.removeOnComplete);

      // Failures must outlive successes: a completed job is noise a day
      // later, a failed one is the whole reason you opened the dashboard.
      const failAge = (options.removeOnFail as { age: number }).age;
      const completeAge = (options.removeOnComplete as { age: number }).age;
      expect(
        failAge,
        `${key}: failures must be retained at least as long as successes`,
      ).toBeGreaterThanOrEqual(completeAge);
    }
  });

  it("gives every queue a retry policy, since BullMQ's default of one attempt is never what these jobs want", async () => {
    const { queueJobOptions } = await import("./queues");

    for (const [key, options] of Object.entries(queueJobOptions)) {
      expect(options.attempts, `${key}.attempts`).toBeGreaterThanOrEqual(2);
      expect(options.backoff, `${key}.backoff`).toMatchObject({
        type: "exponential",
        delay: expect.any(Number),
      });
    }
  });

  it("hands the resolved policy to the real Queue constructor rather than only exporting it", async () => {
    constructedQueues.length = 0;
    const { queues, queueJobOptions } = await import("./queues");

    // Touching the Proxy is what builds the queues (they are lazy).
    void queues.gscBackfill;

    expect(constructedQueues).toHaveLength(40);
    expect(
      constructedQueues.find((queue) => queue.name === "gsc-backfill")?.opts,
    ).toMatchObject({ defaultJobOptions: queueJobOptions.gscBackfill });
    expect(
      constructedQueues.find((queue) => queue.name === "page-status-check")
        ?.opts,
    ).toMatchObject({ defaultJobOptions: queueJobOptions.pageStatusCheck });
  });
});

describe("worker queue audit instrumentation", () => {
  let logs: LogCapture | null = null;

  beforeEach(() => {
    capturedProcessor = null;
    recordWorkerTaskEventMock.mockClear();
  });

  afterEach(() => {
    logs?.restore();
    logs = null;
  });

  it("logs job started at debug level while keeping job completed at info and job failed at error", async () => {
    logs = captureLogs();
    const { createWorker } = await import("./queues");

    createWorker(
      "page-status-check",
      vi.fn(async () => ({ ok: true })),
      1,
    );
    await capturedProcessor?.({ id: "ok-1", data: {} });

    createWorker(
      "page-status-check",
      vi.fn(async () => {
        throw new Error("boom");
      }),
      1,
    );
    await expect(
      capturedProcessor?.({ id: "fail-1", data: {} }),
    ).rejects.toThrow("boom");

    expect(logs.at("debug")).toContainEqual(
      expect.objectContaining({
        level: "debug",
        jobId: "ok-1",
        msg: "job started",
      }),
    );
    expect(
      logs.at("info").filter((line) => line.msg === "job started"),
    ).toHaveLength(0);
    expect(logs.at("info")).toContainEqual(
      expect.objectContaining({
        level: "info",
        jobId: "ok-1",
        msg: "job completed",
      }),
    );
    expect(logs.at("error")).toContainEqual(
      expect.objectContaining({
        level: "error",
        jobId: "fail-1",
        msg: "job failed",
      }),
    );
  });

  it("records started and completed audit events for queue jobs", async () => {
    const { createWorker } = await import("./queues");
    const processor = vi.fn(async () => ({
      success: true,
      projectId: 1,
      pageId: 10,
    }));

    createWorker("page-status-check", processor, 1);

    await capturedProcessor?.({
      id: "page-status-check-10",
      attemptsMade: 1,
      data: { pageId: 10, projectId: 1, triggeredBy: "daily-cron" },
    });

    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(1, {
      source: "queue",
      eventType: "started",
      taskName: "page-status-check",
      queueName: "page-status-check",
      jobId: "page-status-check-10",
      triggeredBy: "daily-cron",
      projectId: 1,
      projectGscPropertyId: null,
      pageId: 10,
      status: "running",
      attempts: 2,
    });
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "queue",
        eventType: "completed",
        taskName: "page-status-check",
        queueName: "page-status-check",
        jobId: "page-status-check-10",
        projectId: 1,
        pageId: 10,
        status: "success",
        attempts: 2,
        summary: { success: true, projectId: 1, pageId: 10 },
      }),
    );
  });

  it("records failed audit events before rethrowing processor errors", async () => {
    const { createWorker } = await import("./queues");
    const error = new Error("network failed");
    const processor = vi.fn(async () => {
      throw error;
    });

    createWorker("page-discovery", processor, 1);

    await expect(
      capturedProcessor?.({
        id: "page-discovery-1",
        data: { projectGscPropertyId: 2 },
      }),
    ).rejects.toThrow(error);

    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "queue",
        eventType: "failed",
        taskName: "page-discovery",
        queueName: "page-discovery",
        jobId: "page-discovery-1",
        projectGscPropertyId: 2,
        status: "failure",
        errorMessage: "network failed",
      }),
    );
  });

  it("skips a failed job whose target row was deleted, without a retry", async () => {
    captureErrorMock.mockClear();
    isJobTargetDeletedMock.mockResolvedValueOnce(true);
    const { createWorker } = await import("#server/workers/queues");
    createWorker("t2-derive", async () => {
      throw new Error("Project 5 not found");
    });

    await expect(
      capturedProcessor!({ id: "job-gone", data: { projectId: 5 } }),
    ).resolves.toEqual({ skipped: "target_deleted" });

    expect(captureErrorMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "completed",
        projectId: null,
        summary: { skipped: "target_deleted" },
      }),
    );
  });

  it("records a deferred job as neither failed nor reported, and rethrows", async () => {
    const { createWorker } = await import("./queues");
    const { DelayedError } = await import("bullmq");
    const { recordWorkerFailure } = await import("#server/utils/metrics");
    const processor = vi.fn(async () => {
      throw new DelayedError();
    });
    vi.mocked(recordWorkerFailure).mockClear();
    captureErrorMock.mockClear();

    createWorker("gsc-backfill", processor, 1);

    await expect(
      capturedProcessor?.({ id: "deferred-1", data: {} }),
    ).rejects.toBeInstanceOf(DelayedError);

    expect(recordWorkerFailure).not.toHaveBeenCalled();
    expect(captureErrorMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: "completed",
        status: "success",
        summary: { deferred: true },
      }),
    );
  });
});
