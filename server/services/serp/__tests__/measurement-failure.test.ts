import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findByUnitDate: vi.fn<
    () => Promise<{ status: string; retryCount: number } | null>
  >(async () => null),
  recordFailedResult: vi.fn(async () => {}),
  findEnqueuedAt: vi.fn(async () => new Date("2026-12-27T04:00:00Z")),
  markRetrieved: vi.fn(async () => {}),
  listProjectIdsBySerpKeywordId: vi.fn(async () => []),
  publishProjectEvent: vi.fn(async () => {}),
  recordWorkerTaskEvent: vi.fn(async () => {}),
  serpEnqueueAdd: vi.fn(async () => {}),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  findByUnitDate: mocks.findByUnitDate,
  recordFailedResult: mocks.recordFailedResult,
  insertIgnoringDuplicates: vi.fn(async () => 0),
  listActiveUnitsLackingRowOn: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findEnqueuedAt: mocks.findEnqueuedAt,
  markRetrieved: mocks.markRetrieved,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listProjectIdsBySerpKeywordId: mocks.listProjectIdsBySerpKeywordId,
}));
vi.mock("#server/services/events/project-events", () => ({
  createSerpMeasurementCompleteEvent: vi.fn((...args: unknown[]) => ({
    type: "serp-measurement-complete",
    args,
  })),
  createSerpMeasurementFailedEvent: vi.fn((...args: unknown[]) => ({
    type: "serp-measurement-failed",
    args,
  })),
  createSerpMeasurementPartialEvent: vi.fn((...args: unknown[]) => ({
    type: "serp-measurement-partial",
    args,
  })),
  publishProjectEvent: mocks.publishProjectEvent,
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/workers/queues", () => ({
  queues: {
    serpEnqueue: {
      add: mocks.serpEnqueueAdd,
    },
  },
}));

const { isTerminalProviderStatusCode, recordTaskFailure } =
  await import("../measurement");

describe("isTerminalProviderStatusCode", () => {
  it.each([40102, 40501, 40400, 40401, 40402])(
    "classifies deterministic terminal code %i as non-retryable",
    (code) => {
      expect(isTerminalProviderStatusCode(code)).toBe(true);
    },
  );

  it.each([
    40202,
    40209,
    42900,
    50000,
    50400,
    50402,
    40601,
    40602,
    20000,
    null,
  ])("keeps transient/server/in-flight/unknown code %s retryable", (code) => {
    expect(isTerminalProviderStatusCode(code)).toBe(false);
  });
});

describe("recordTaskFailure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByUnitDate.mockResolvedValue(null);
  });

  it.each([
    [40102, "No Search Results."],
    [40501, "Invalid Field."],
    [40400, "Not Found."],
    [40401, "Task Not Found."],
    [40402, "Task Expired."],
  ])(
    "records failure WITHOUT scheduling a retry on terminal status %i (%s)",
    async (statusCode, statusMessage) => {
      await recordTaskFailure({
        serpKeywordId: 42,
        providerTaskId: `task-${statusCode}`,
        depthRequested: 20,
        statusCode,
        statusMessage,
      });

      expect(mocks.serpEnqueueAdd).not.toHaveBeenCalled();
      expect(mocks.recordFailedResult).toHaveBeenCalledTimes(1);
      expect(mocks.recordFailedResult).toHaveBeenCalledWith({
        measurement: expect.objectContaining({
          serpKeywordId: 42,
          status: "failed",
          providerTaskId: `task-${statusCode}`,
          retryCount: 0,
          errorCode: "provider_error",
          errorMessage: `DataForSEO status ${statusCode}: ${statusMessage}`,
        }),
        providerTaskId: `task-${statusCode}`,
      });
      expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledTimes(1);
    },
  );

  it("preserves existing retryCount on a terminal error without incrementing or re-enqueueing", async () => {
    mocks.findByUnitDate.mockResolvedValue({
      status: "failed",
      retryCount: 1,
    });

    await recordTaskFailure({
      serpKeywordId: 42,
      providerTaskId: "task-40102-after-retry",
      depthRequested: 20,
      statusCode: 40102,
      statusMessage: "No Search Results.",
    });

    expect(mocks.serpEnqueueAdd).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).toHaveBeenCalledWith({
      measurement: expect.objectContaining({
        retryCount: 1,
        status: "failed",
      }),
      providerTaskId: "task-40102-after-retry",
    });
  });

  it.each([
    [50000, "Internal Error."],
    [42900, "Too Many Requests."],
    [40202, "Rate Limit Exceeded."],
    [40209, "Rate Limit Exceeded."],
    [50400, "Gateway Timeout."],
    [null, "Network Error"],
  ])(
    "still schedules a retry for transient/server status %s (%s)",
    async (statusCode, statusMessage) => {
      await recordTaskFailure({
        serpKeywordId: 77,
        providerTaskId: "task-transient",
        depthRequested: 20,
        statusCode,
        statusMessage,
      });

      expect(mocks.serpEnqueueAdd).toHaveBeenCalledTimes(1);
      expect(mocks.serpEnqueueAdd).toHaveBeenCalledWith(
        expect.stringMatching(/^serp-retry-77-/),
        { serpKeywordIds: [77], triggeredBy: "measurement-retry" },
        expect.objectContaining({ delay: expect.any(Number) }),
      );
      expect(mocks.recordFailedResult).toHaveBeenCalledWith({
        measurement: expect.objectContaining({
          serpKeywordId: 77,
          status: "failed",
          retryCount: 1,
        }),
        providerTaskId: "task-transient",
      });
    },
  );

  it("ignores in-flight codes without writing or scheduling retries", async () => {
    await recordTaskFailure({
      serpKeywordId: 42,
      providerTaskId: "task-40602",
      depthRequested: 20,
      statusCode: 40602,
      statusMessage: "Task In Queue.",
    });

    expect(mocks.serpEnqueueAdd).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
  });

  it("does not downgrade an existing ok measurement and still marks the task retrieved", async () => {
    mocks.findByUnitDate.mockResolvedValue({ status: "ok", retryCount: 0 });

    await recordTaskFailure({
      serpKeywordId: 42,
      providerTaskId: "task-late-fail",
      depthRequested: 20,
      statusCode: 50000,
      statusMessage: "Internal Error.",
    });

    expect(mocks.markRetrieved).toHaveBeenCalledWith("task-late-fail");
    expect(mocks.serpEnqueueAdd).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
  });
});
