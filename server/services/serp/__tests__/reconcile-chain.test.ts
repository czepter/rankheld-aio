import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findStaleOpenRows: vi.fn(async () => [] as { providerTaskId: string }[]),
  abandonPastGiveUp: vi.fn(),
  findKnownProviderTaskIds: vi.fn(async () => new Set<string>()),
  recordAbandonedTasks: vi.fn(async () => undefined),
  fillMissingMeasurements: vi.fn(async () => ({ dates: [], inserted: 0 })),
  importSerpResult: vi.fn(async () => ({ ok: true as const })),
  fetchSerpTaskResult: vi.fn(async () => ({ tasks: [] })),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("#server/infra/sentry", () => ({ captureError: vi.fn() }));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findStaleOpenRows: mocks.findStaleOpenRows,
  abandonPastGiveUp: mocks.abandonPastGiveUp,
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
      fetchReadySerpTasks: async () => [],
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
