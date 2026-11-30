import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findStaleOpenRows: vi.fn(async () => [] as { providerTaskId: string }[]),
  abandonPastGiveUp: vi.fn(),
  findKnownProviderTaskIds: vi.fn(async () => new Set<string>()),
  recordAbandonedTasks: vi.fn(async () => undefined),
  fillMissingMeasurements: vi.fn(async () => ({ dates: [], inserted: 0 })),
  importSerpResult: vi.fn(async () => ({ ok: true as const })),
  fetchSerpTaskResult: vi.fn(async (_id: string) => ({ tasks: [] })),
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  listExistingProviderTaskIds: vi.fn(
    async (_ids: string[]) => new Set<string>(),
  ),
  logError: vi.fn(),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: mocks.logError,
  }),
}));
vi.mock("#server/infra/sentry", () => ({ captureError: vi.fn() }));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findStaleOpenRows: mocks.findStaleOpenRows,
  abandonPastGiveUp: mocks.abandonPastGiveUp,
  listExistingProviderTaskIds: mocks.listExistingProviderTaskIds,
}));
vi.mock("#server/repositories/serp-measurement-query.repo", () => ({
  findKnownProviderTaskIds: mocks.findKnownProviderTaskIds,
}));
vi.mock("#server/services/serp/import", () => ({
  importSerpResult: mocks.importSerpResult,
  importVolumeResult: vi.fn(),
}));
vi.mock("#server/services/serp/measurement", () => ({
  recordAbandonedTasks: mocks.recordAbandonedTasks,
  fillMissingMeasurements: mocks.fillMissingMeasurements,
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: vi.fn(async () => true),
}));
vi.mock("#server/workers/lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return {
      fetchReadySerpTasks: mocks.fetchReadySerpTasks,
      fetchReadyVolumeTasks: async () => [],
      fetchSerpTaskResult: mocks.fetchSerpTaskResult,
    };
  }),
}));

const row = (providerTaskId: string) => ({
  providerTaskId,
  serpKeywordId: 42,
  enqueuedAt: new Date("2026-11-01T04:00:00Z"),
});

describe("reconcile and chain queries (B3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.abandonPastGiveUp.mockResolvedValue([]);
  });

  it("sweep 3 closes a chain query but writes no failed day row for it", async () => {
    mocks.abandonPastGiveUp.mockResolvedValue([
      row("chain-task"),
      row("single-task"),
    ]);
    mocks.findKnownProviderTaskIds.mockResolvedValue(new Set(["chain-task"]));

    const { reconcileSerpTasks } = await import("../reconcile");
    const result = await reconcileSerpTasks();

    expect(result.abandoned).toBe(2);
    expect(mocks.recordAbandonedTasks).toHaveBeenCalledWith([
      row("single-task"),
    ]);
  });

  it("sweep 2 delivers a chain query through the same import, nothing else", async () => {
    mocks.findStaleOpenRows.mockResolvedValue([
      { providerTaskId: "chain-task" },
    ]);

    const { reconcileSerpTasks } = await import("../reconcile");
    await reconcileSerpTasks();

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("chain-task");
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
  });
});

describe("sweep 1a on the shared provider account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.abandonPastGiveUp.mockResolvedValue([]);
    mocks.findStaleOpenRows.mockResolvedValue([]);
  });

  const ready = [
    { id: "foreign", tag: "babybauchshooting jena|DE|2026-11-29" },
    { id: "own", tag: "run:42" },
    { id: "logged-foreign-tag", tag: "legacy-no-id" },
    { id: "logged-empty-tag", tag: "" },
  ];

  it("never fetches a task Rankheld did not post, and counts it", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce(ready);
    mocks.listExistingProviderTaskIds.mockResolvedValueOnce(
      new Set(["logged-foreign-tag", "logged-empty-tag"]),
    );

    const { reconcileSerpTasks } = await import("../reconcile");
    const result = await reconcileSerpTasks();

    expect(mocks.fetchSerpTaskResult.mock.calls.map(([id]) => id)).toEqual([
      "own",
      "logged-foreign-tag",
      "logged-empty-tag",
    ]);
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      tasksReadySerp: 3,
      foreignSkipped: 1,
      failures: 0,
    });
    expect(mocks.logError).not.toHaveBeenCalled();
    // one lookup, only for the ids whose tag did not pass on its own
    expect(mocks.listExistingProviderTaskIds).toHaveBeenCalledTimes(1);
    expect(mocks.listExistingProviderTaskIds).toHaveBeenCalledWith([
      "foreign",
      "logged-foreign-tag",
      "logged-empty-tag",
    ]);
  });

  it("does not count a fetched task the import then rejects", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "own", tag: "run:42" },
    ]);
    mocks.importSerpResult.mockResolvedValueOnce({
      ok: false,
      reason: "foreign-task",
    } as never);

    const { reconcileSerpTasks } = await import("../reconcile");
    const result = await reconcileSerpTasks();

    expect(result).toMatchObject({
      tasksReadySerp: 0,
      foreignSkipped: 0,
      failures: 0,
    });
  });

  it("fails the job, fetching nothing, when the lookup fails", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce(ready);
    mocks.listExistingProviderTaskIds.mockRejectedValueOnce(
      new Error("db down"),
    );

    const { reconcileSerpTasks } = await import("../reconcile");

    await expect(reconcileSerpTasks()).rejects.toThrow("db down");
    expect(mocks.fetchSerpTaskResult).not.toHaveBeenCalled();
  });
});
