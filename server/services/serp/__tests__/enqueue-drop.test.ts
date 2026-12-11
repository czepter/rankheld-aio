import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMeasurableByIds: vi.fn(),
  findAllMeasurable: vi.fn(),
  updateLastEnqueuedAtByIds: vi.fn(async () => undefined),
  findOpenSerpKeywordIds: vi.fn(async () => []),
  insertLogRowsIgnoringDuplicates: vi.fn(async () => undefined),
  enqueue: vi.fn(),
}));

// The real logger validates the whole server env on first use.
// The spend guard has its own tests; here it lets every unit through.
vi.mock("#server/services/serp/enqueue-spend", () => ({
  createSkipCollector: () => ({
    unitsSkipped: 0,
    add: vi.fn(),
    countUnit: vi.fn(),
    flush: vi.fn(async () => undefined),
  }),
  planRankCheckBatch: async (batch: unknown[]) => ({
    postable: batch,
    payingProjects: undefined,
    accepted: async () => undefined,
    settle: async () => undefined,
    finish: async () => undefined,
  }),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findMeasurableByIds: mocks.findMeasurableByIds,
  findAllMeasurable: mocks.findAllMeasurable,
  updateLastEnqueuedAtByIds: mocks.updateLastEnqueuedAtByIds,
}));

vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: mocks.findOpenSerpKeywordIds,
  insertLogRowsIgnoringDuplicates: mocks.insertLogRowsIgnoringDuplicates,
}));

vi.mock("#server/workers/lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return {
      enqueue: mocks.enqueue,
    };
  }),
}));

function unit(id: number, keyword: string) {
  return {
    id,
    normalizedKeyword: keyword,
    locationCode: 1,
    languageCode: "de",
    device: "desktop",
    fetchFrequency: "high",
    lastEnqueuedAt: null,
  };
}

/**
 * The cadence gate, at the repository boundary.
 *
 * `lastEnqueuedAt` is what `isSerpKeywordDue` reads, so stamping it for a
 * unit that never got a provider task id takes that unit out of circulation:
 * the reconcile sweep cannot see it (no `serp_task_log` row exists to find)
 * and the next cron will not re-enqueue it. It goes quiet, and `enqueued`
 * still counted it, so nothing anywhere reports a problem.
 *
 * The sibling assertions in
 * server/workers/processors/__tests__/serp-enqueue.test.ts drive this through
 * a mocked `db`, where the id list is buried inside a Drizzle SQL object.
 * Mocking the repository instead is what makes the id list directly
 * readable — which is the only thing that makes this assertion mean
 * anything.
 */
describe("enqueueSerpTasks — units without a provider task id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOpenSerpKeywordIds.mockResolvedValue([]);
    mocks.insertLogRowsIgnoringDuplicates.mockResolvedValue(undefined);
    mocks.updateLastEnqueuedAtByIds.mockResolvedValue(undefined);
  });

  it("stamps lastEnqueuedAt only for units the provider gave a task id", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockResolvedValue([{ providerTaskId: "task-10" }, {}]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10, 11]);

    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 1,
      skippedSpendLimit: 0,
    });
    // Unit 11 is NOT stamped, so it stays due and the next run retries it.
    expect(mocks.updateLastEnqueuedAtByIds).toHaveBeenCalledTimes(1);
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10]);
  });

  it("stamps nothing at all when the provider returns no task ids", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a")]);
    mocks.enqueue.mockResolvedValue([{}]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10]);

    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 1,
      skippedSpendLimit: 0,
    });
    expect(mocks.updateLastEnqueuedAtByIds).not.toHaveBeenCalled();
    expect(mocks.insertLogRowsIgnoringDuplicates).not.toHaveBeenCalled();
  });

  it("still stamps every unit when the provider returns a task id for each", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockResolvedValue([
      { providerTaskId: "task-10" },
      { providerTaskId: "task-11" },
    ]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10, 11]);

    expect(result).toEqual({
      enqueued: 2,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
    });
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10, 11]);
  });
});

/**
 * Pausing the last tracking of a unit must stop its queries, also the ones a
 * retry or a first measurement would send. The repository filter does the work
 * (`findMeasurableByIds`/`findAllMeasurable`); here the service must not fall
 * back to a lookup that ignores it.
 */
describe("enqueueSerpTasks — units without an active tracking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOpenSerpKeywordIds.mockResolvedValue([]);
  });

  it("sends no query and stamps nothing when an explicit id has no active tracking", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10]);

    expect(mocks.findMeasurableByIds).toHaveBeenCalledWith([10]);
    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.updateLastEnqueuedAtByIds).not.toHaveBeenCalled();
  });

  it("reads the daily-cron units from the measurable list only", async () => {
    mocks.findAllMeasurable.mockResolvedValue([]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks();

    expect(mocks.findAllMeasurable).toHaveBeenCalledTimes(1);
    expect(mocks.findMeasurableByIds).not.toHaveBeenCalled();
    expect(result.enqueued).toBe(0);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});
