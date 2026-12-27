import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMeasurableByIds: vi.fn(),
  findAllMeasurable: vi.fn(),
  updateLastEnqueuedAtByIds: vi.fn(),
  claimForPost: vi.fn(),
  releaseClaim: vi.fn(),
  listByUnitsOnDate: vi.fn(),
  findOpenSerpKeywordIds: vi.fn(),
  insertLogRowsIgnoringDuplicates: vi.fn(),
  serpDepthOfProject: vi.fn(),
  planRankCheckBatch: vi.fn(),
  createSkipCollector: vi.fn(),
  recordPostedSerpTasks: vi.fn(),
  recordUnconfirmedSerpTasks: vi.fn(),
  providerEnqueue: vi.fn(),
  inTransaction: vi.fn(),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findMeasurableByIds: mocks.findMeasurableByIds,
  findAllMeasurable: mocks.findAllMeasurable,
  updateLastEnqueuedAtByIds: mocks.updateLastEnqueuedAtByIds,
  claimForPost: mocks.claimForPost,
  releaseClaim: mocks.releaseClaim,
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsOnDate: mocks.listByUnitsOnDate,
}));

vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: mocks.findOpenSerpKeywordIds,
  insertLogRowsIgnoringDuplicates: mocks.insertLogRowsIgnoringDuplicates,
}));

vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: mocks.inTransaction,
}));

vi.mock("../depth", () => ({
  instanceSerpDepth: () => 20,
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

vi.mock("../enqueue-spend", () => ({
  createSkipCollector: mocks.createSkipCollector,
  planRankCheckBatch: mocks.planRankCheckBatch,
}));

vi.mock("#server/services/provider/task-ledger", () => ({
  recordPostedSerpTasks: mocks.recordPostedSerpTasks,
  recordUnconfirmedSerpTasks: mocks.recordUnconfirmedSerpTasks,
}));

vi.mock("#server/workers/lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return { enqueue: mocks.providerEnqueue };
  }),
}));

const { enqueueSerpTasks } = await import("../enqueue");
const { filterUnitsNeedingFirstMeasurement, measurementSatisfiesDepth } =
  await import("../first-measurement");
const { processSerpEnqueue } =
  await import("#server/workers/processors/serp-enqueue");

function makeUnitRow(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    keyword: `kw-${id}`,
    normalizedKeyword: `kw-${id}`,
    locationCode: 2276,
    languageCode: "de",
    device: "desktop",
    active: true,
    fetchFrequency: "high",
    lastEnqueuedAt: null,
    lastMeasuredAt: null,
    createdAt: new Date("2026-12-27T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inTransaction.mockImplementation(async (fn: () => unknown) => fn());
  mocks.findOpenSerpKeywordIds.mockResolvedValue([]);
  mocks.insertLogRowsIgnoringDuplicates.mockResolvedValue(undefined);
  mocks.updateLastEnqueuedAtByIds.mockResolvedValue(undefined);
  mocks.recordPostedSerpTasks.mockResolvedValue({ complete: true });
  mocks.createSkipCollector.mockReturnValue({
    unitsSkipped: 0,
    skippedUnitIds: [],
    add: vi.fn(),
    countUnit: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  });
  mocks.planRankCheckBatch.mockImplementation(async (batch: unknown[]) => ({
    postable: batch,
    payingProjects: undefined,
    withhold: vi.fn().mockResolvedValue(undefined),
    charged: vi.fn().mockResolvedValue(undefined),
    markPosted: vi.fn(),
    settle: vi.fn().mockResolvedValue(undefined),
    finish: vi.fn().mockResolvedValue(undefined),
  }));
  mocks.providerEnqueue.mockImplementation(async (inputs: unknown[]) =>
    inputs.map((_, idx) => ({
      providerTaskId: `dfs-task-${idx + 1}`,
      costUsd: 0.0018,
    })),
  );
});

describe("measurementSatisfiesDepth", () => {
  it("accepts ok and short-list measurements at or above requiredDepth", () => {
    expect(
      measurementSatisfiesDepth(
        { status: "ok", depthRequested: 20, failedPages: [] },
        20,
      ),
    ).toBe(true);
    expect(
      measurementSatisfiesDepth(
        { status: "ok", depthRequested: 50, failedPages: [] },
        20,
      ),
    ).toBe(true);
    expect(
      measurementSatisfiesDepth(
        { status: "partial", depthRequested: 50, failedPages: [] },
        50,
      ),
    ).toBe(true);
  });

  it("rejects shallower, holed, failed, empty, or legacy measurements", () => {
    expect(
      measurementSatisfiesDepth(
        { status: "ok", depthRequested: 20, failedPages: [] },
        50,
      ),
    ).toBe(false);
    expect(
      measurementSatisfiesDepth(
        { status: "partial", depthRequested: 20, failedPages: [] },
        50,
      ),
    ).toBe(false);
    expect(
      measurementSatisfiesDepth(
        { status: "partial", depthRequested: 50, failedPages: [2] },
        20,
      ),
    ).toBe(false);
    expect(
      measurementSatisfiesDepth(
        { status: "failed", depthRequested: 50, failedPages: [1, 2] },
        20,
      ),
    ).toBe(false);
    expect(
      measurementSatisfiesDepth(
        { status: "empty", depthRequested: 50, failedPages: [1] },
        20,
      ),
    ).toBe(false);
    expect(
      measurementSatisfiesDepth(
        { status: "unknown_legacy", depthRequested: 50, failedPages: [] },
        20,
      ),
    ).toBe(false);
  });
});

describe("filterUnitsNeedingFirstMeasurement", () => {
  it("filters out only units already satisfied today at >= project depth", async () => {
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 1,
        status: "ok",
        depthRequested: 50,
        failedPages: [],
      },
      {
        serpKeywordId: 2,
        status: "partial",
        depthRequested: 100,
        failedPages: [],
      },
      {
        serpKeywordId: 3,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
      {
        serpKeywordId: 4,
        status: "failed",
        depthRequested: 50,
        failedPages: [1, 2, 3, 4, 5],
      },
      {
        serpKeywordId: 5,
        status: "partial",
        depthRequested: 50,
        failedPages: [3],
      },
    ]);

    const needed = await filterUnitsNeedingFirstMeasurement(
      42,
      [1, 2, 3, 4, 5, 6],
      new Date("2026-12-27T14:00:00Z"),
    );

    expect(mocks.listByUnitsOnDate).toHaveBeenCalledWith(
      [1, 2, 3, 4, 5, 6],
      "2026-12-27",
    );
    expect(needed).toEqual([3, 4, 5, 6]);
  });

  it("returns early without querying when serpKeywordIds is empty", async () => {
    expect(await filterUnitsNeedingFirstMeasurement(42, [])).toEqual([]);
    expect(mocks.serpDepthOfProject).not.toHaveBeenCalled();
    expect(mocks.listByUnitsOnDate).not.toHaveBeenCalled();
  });
});

describe("enqueueSerpTasks first-measurement same-day skip", () => {
  it("skips posting a duplicate task when already measured today at >= project depth", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 10,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
    ]);

    const result = await enqueueSerpTasks([10], {
      firstMeasurementForProjectId: 99,
    });

    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    expect(mocks.providerEnqueue).not.toHaveBeenCalled();
    expect(mocks.findOpenSerpKeywordIds).not.toHaveBeenCalled();
  });

  it("enqueues when project requires depth 50 and today's measurement only had depth 20", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 10,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
    ]);

    const result = await enqueueSerpTasks([10], {
      firstMeasurementForProjectId: 99,
    });

    expect(result.enqueued).toBe(1);
    expect(mocks.providerEnqueue).toHaveBeenCalledTimes(1);
  });

  it("enqueues when today's measurement failed", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 10,
        status: "failed",
        depthRequested: 20,
        failedPages: [1, 2],
      },
    ]);

    const result = await enqueueSerpTasks([10], {
      firstMeasurementForProjectId: 99,
    });

    expect(result.enqueued).toBe(1);
    expect(mocks.providerEnqueue).toHaveBeenCalledTimes(1);
  });

  it("leaves measurement-retry (explicitIds without firstMeasurementForProjectId) untouched", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);

    const result = await enqueueSerpTasks([10]);

    expect(result.enqueued).toBe(1);
    expect(mocks.serpDepthOfProject).not.toHaveBeenCalled();
    expect(mocks.listByUnitsOnDate).not.toHaveBeenCalled();
    expect(mocks.providerEnqueue).toHaveBeenCalledTimes(1);
  });

  it("leaves follow-up path untouched even if firstMeasurementForProjectId is present", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);
    mocks.claimForPost.mockResolvedValue([10]);

    const result = await enqueueSerpTasks([10], {
      followUp: 1,
      requested: true,
      firstMeasurementForProjectId: 99,
    });

    expect(result.enqueued).toBe(1);
    expect(mocks.serpDepthOfProject).not.toHaveBeenCalled();
    expect(mocks.listByUnitsOnDate).not.toHaveBeenCalled();
    expect(mocks.providerEnqueue).toHaveBeenCalledTimes(1);
  });

  it("forwards firstMeasurementForProjectId through processSerpEnqueue while keeping measurement-retry untouched", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([makeUnitRow(10)]);
    mocks.serpDepthOfProject.mockResolvedValue(20);
    mocks.listByUnitsOnDate.mockResolvedValue([
      {
        serpKeywordId: 10,
        status: "ok",
        depthRequested: 20,
        failedPages: [],
      },
    ]);

    const skipped = await processSerpEnqueue({
      data: {
        serpKeywordIds: [10],
        triggeredBy: "keyword-added",
        firstMeasurementForProjectId: 99,
      },
    });
    expect(skipped.enqueued).toBe(0);
    expect(mocks.providerEnqueue).not.toHaveBeenCalled();

    const retried = await processSerpEnqueue({
      data: {
        serpKeywordIds: [10],
        triggeredBy: "measurement-retry",
      },
    });
    expect(retried.enqueued).toBe(1);
    expect(mocks.providerEnqueue).toHaveBeenCalledTimes(1);
  });
});
