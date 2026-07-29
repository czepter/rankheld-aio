import { beforeEach, describe, expect, it, vi } from "vitest";

let capturedProcessor:
  | ((job: {
      id?: string;
      data: unknown;
      attemptsMade?: number;
    }) => Promise<unknown>)
  | null = null;

const recordWorkerTaskEventMock = vi.fn(async () => true);

vi.mock("bullmq", () => ({
  Queue: class {
    name: string;

    constructor(name: string) {
      this.name = name;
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
  logWorkerEvent: vi.fn(),
}));

vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

describe("worker queue audit instrumentation", () => {
  beforeEach(() => {
    capturedProcessor = null;
    recordWorkerTaskEventMock.mockClear();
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
});
