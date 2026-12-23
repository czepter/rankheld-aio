import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "#server/services/provider/errors";

const mocks = vi.hoisted(() => ({
  findMeasurableByIds: vi.fn(),
  findAllMeasurable: vi.fn(),
  updateLastEnqueuedAtByIds: vi.fn(async () => undefined),
  claimForPost: vi.fn(async (ids: number[]) => ids),
  releaseClaim: vi.fn(async () => undefined),
  findOpenSerpKeywordIds: vi.fn(async () => []),
  insertLogRowsIgnoringDuplicates: vi.fn(async () => undefined),
  enqueue: vi.fn(),
  flush: vi.fn(async () => undefined),
  recordPosted: vi.fn(async () => ({ complete: true })),
  recordUnconfirmed: vi.fn(async () => ({ complete: true })),
}));

// The real logger validates the whole server env on first use.
// The spend guard has its own tests; here it lets every unit through.
vi.mock("#server/services/serp/enqueue-spend", () => ({
  createSkipCollector: () => ({
    unitsSkipped: 0,
    add: vi.fn(),
    countUnit: vi.fn(),
    flush: mocks.flush,
  }),
  planRankCheckBatch: async (batch: unknown[]) => ({
    postable: batch,
    payingProjects: undefined,
    withhold: async () => undefined,
    charged: async () => undefined,
    markPosted: () => undefined,
    settle: async () => undefined,
    finish: async () => undefined,
  }),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findMeasurableByIds: mocks.findMeasurableByIds,
  findAllMeasurable: mocks.findAllMeasurable,
  updateLastEnqueuedAtByIds: mocks.updateLastEnqueuedAtByIds,
  claimForPost: mocks.claimForPost,
  releaseClaim: mocks.releaseClaim,
}));

vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: mocks.findOpenSerpKeywordIds,
  insertLogRowsIgnoringDuplicates: mocks.insertLogRowsIgnoringDuplicates,
}));

vi.mock("#server/services/provider/task-ledger", () => ({
  recordPostedSerpTasks: mocks.recordPosted,
  recordUnconfirmedSerpTasks: mocks.recordUnconfirmed,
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
    active: true,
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
      unconfirmed: 0,
      deferred: 0,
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
      unconfirmed: 0,
      deferred: 0,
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
      unconfirmed: 0,
      deferred: 0,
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
      unconfirmed: 0,
      deferred: 0,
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

describe("enqueueSerpTasks — tasks the provider refused", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOpenSerpKeywordIds.mockResolvedValue([]);
    mocks.insertLogRowsIgnoringDuplicates.mockResolvedValue(undefined);
    mocks.updateLastEnqueuedAtByIds.mockResolvedValue(undefined);
    mocks.recordPosted.mockResolvedValue({ complete: true });
    mocks.recordUnconfirmed.mockResolvedValue({ complete: true });
  });

  it("neither logs, charges nor stamps a task with a failing status_code", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockResolvedValue([
      { providerTaskId: "task-10", costUsd: 0.0018 },
      { providerTaskId: null, costUsd: null, rejectedStatusCode: 40210 },
    ]);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10, 11]);

    expect(result.droppedNoTaskId).toBe(1);
    expect(mocks.insertLogRowsIgnoringDuplicates.mock.calls[0]![0]).toEqual([
      { serpKeywordId: 10, providerTaskId: "task-10", costUsd: 0.0018 },
    ]);
    expect(mocks.recordPosted.mock.calls[0]![0]).toHaveLength(1);
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10]);
  });

  it("stamps a posted batch before the next batch is sent", async () => {
    const units = Array.from({ length: 101 }, (_value, index) =>
      unit(100 + index, `k${index}`),
    );
    mocks.findMeasurableByIds.mockResolvedValue(units);
    mocks.enqueue
      .mockImplementationOnce(async (batch: unknown[]) =>
        batch.map((_input, index) => ({ providerTaskId: `task-${index}` })),
      )
      .mockRejectedValueOnce(new Error("redis down"));

    const { enqueueSerpTasks } = await import("../enqueue");
    await expect(enqueueSerpTasks(units.map((u) => u.id))).rejects.toThrow(
      "redis down",
    );

    // The first hundred were posted: they are stamped even though the run threw.
    expect(mocks.updateLastEnqueuedAtByIds).toHaveBeenCalledTimes(1);
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toHaveLength(100);
  });

  it("counts a batch that timed out as spend, stamps it and does not throw", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockRejectedValue(
      new ProviderError("provider_timeout", "timed out", null, true),
    );

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10, 11]);

    expect(result).toMatchObject({ enqueued: 0, unconfirmed: 2, deferred: 0 });
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10, 11]);
    expect(mocks.recordUnconfirmed).toHaveBeenCalledTimes(1);
    expect(mocks.recordUnconfirmed.mock.calls[0]![0]).toHaveLength(2);
    expect(mocks.insertLogRowsIgnoringDuplicates).not.toHaveBeenCalled();
  });

  it("stops after a batch without an answer and hands the untried batches to a follow-up with their ids", async () => {
    const units = Array.from({ length: 250 }, (_value, index) =>
      unit(100 + index, `k${index}`),
    );
    mocks.findMeasurableByIds.mockResolvedValue(units);
    mocks.enqueue.mockRejectedValue(
      new ProviderError("provider_timeout", "timed out", null, true),
    );
    const scheduler = vi.fn(async () => undefined);

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks(
      units.map((u) => u.id),
      { scheduler },
    );

    // One attempt, one booking: an outage must not post every batch.
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.recordUnconfirmed).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ unconfirmed: 100, deferred: 150 });
    expect(scheduler).toHaveBeenCalledTimes(1);
    const [queue, ids, followUp] = scheduler.mock.calls[0] as unknown as [
      string,
      number[],
      number,
    ];
    expect(queue).toBe("serp-enqueue");
    expect(followUp).toBe(1);
    expect(ids).toEqual(units.slice(100).map((u) => u.id));
  });

  it("does not schedule another follow-up once the limit is reached", async () => {
    const units = Array.from({ length: 150 }, (_value, index) =>
      unit(100 + index, `k${index}`),
    );
    mocks.findMeasurableByIds.mockResolvedValue(units);
    mocks.enqueue.mockRejectedValue(
      new ProviderError("provider_timeout", "timed out", null, true),
    );
    const scheduler = vi.fn(async () => undefined);

    const { enqueueSerpTasks } = await import("../enqueue");
    const { MAX_FOLLOW_UPS } = await import("../follow-up");
    const result = await enqueueSerpTasks(
      units.map((u) => u.id),
      { scheduler, followUp: MAX_FOLLOW_UPS },
    );

    expect(scheduler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ unconfirmed: 100, deferred: 0 });
  });

  it("flushes the skipped units even when the run fails", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a")]);
    mocks.enqueue.mockRejectedValue(
      new ProviderError("provider_failed", "refused", null, false),
    );

    const { enqueueSerpTasks } = await import("../enqueue");
    await expect(enqueueSerpTasks([10])).rejects.toBeInstanceOf(ProviderError);

    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it("still books and stamps a posted batch when the task log insert fails, and does not post it again", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockResolvedValue([
      { providerTaskId: "task-10", costUsd: 0.0018 },
      { providerTaskId: "task-11", costUsd: 0.0018 },
    ]);
    mocks.insertLogRowsIgnoringDuplicates.mockRejectedValue(
      new Error("deadlock detected"),
    );

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks([10, 11]);

    expect(result).toMatchObject({ enqueued: 2 });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.recordPosted).toHaveBeenCalledTimes(1);
    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10, 11]);
  });

  it("does not fail the run when one batch is refused and others are accepted", async () => {
    const units = Array.from({ length: 101 }, (_value, index) =>
      unit(100 + index, `k${index}`),
    );
    mocks.findMeasurableByIds.mockResolvedValue(units);
    mocks.enqueue
      .mockImplementationOnce(async (batch: unknown[]) =>
        batch.map(() => ({
          providerTaskId: null,
          costUsd: null,
          rejectedStatusCode: 40501,
        })),
      )
      .mockImplementationOnce(async (batch: unknown[]) =>
        batch.map((_input, index) => ({ providerTaskId: `task-${index}` })),
      );

    const { enqueueSerpTasks } = await import("../enqueue");
    const result = await enqueueSerpTasks(units.map((u) => u.id));

    // The later batch is still posted: one refused batch must not starve it.
    expect(result).toMatchObject({ enqueued: 1, droppedNoTaskId: 100 });
  });

  it("stamps a posted batch even when the ledger write throws", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a")]);
    mocks.enqueue.mockResolvedValue([{ providerTaskId: "task-10" }]);
    mocks.recordPosted.mockRejectedValue(new Error("ledger down"));

    const { enqueueSerpTasks } = await import("../enqueue");
    await expect(enqueueSerpTasks([10])).rejects.toThrow("ledger down");

    expect(mocks.updateLastEnqueuedAtByIds.mock.calls[0]![0]).toEqual([10]);
  });

  it("fails the run when the provider refuses every task, without booking or stamping", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a"), unit(11, "b")]);
    mocks.enqueue.mockResolvedValue([
      { providerTaskId: null, costUsd: null, rejectedStatusCode: 40210 },
      { providerTaskId: null, costUsd: null, rejectedStatusCode: 40210 },
    ]);

    const { enqueueSerpTasks } = await import("../enqueue");
    await expect(enqueueSerpTasks([10, 11])).rejects.toMatchObject({
      code: "provider_out_of_balance",
      possiblyBilled: false,
    });

    expect(mocks.recordPosted).not.toHaveBeenCalled();
    expect(mocks.recordUnconfirmed).not.toHaveBeenCalled();
    expect(mocks.updateLastEnqueuedAtByIds).not.toHaveBeenCalled();
  });

  it("does not count a failure that cannot have been billed", async () => {
    mocks.findMeasurableByIds.mockResolvedValue([unit(10, "a")]);
    mocks.enqueue.mockRejectedValue(
      new ProviderError("provider_failed", "refused", null, false),
    );

    const { enqueueSerpTasks } = await import("../enqueue");
    await expect(enqueueSerpTasks([10])).rejects.toBeInstanceOf(ProviderError);

    expect(mocks.recordUnconfirmed).not.toHaveBeenCalled();
    expect(mocks.updateLastEnqueuedAtByIds).not.toHaveBeenCalled();
  });
});
