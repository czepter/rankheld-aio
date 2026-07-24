import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn() },
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchSerpTaskResult: vi.fn(async (_id: string) => ({})),
  fetchReadyVolumeTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchVolumeTaskResult: vi.fn(async (_id: string) => ({})),
  importSerpResult: vi.fn(async () => ({ ok: true }) as const),
  importVolumeResult: vi.fn(async () => ({ rows: 0, upserted: 0 })),
  recordWorkerTaskEvent: vi.fn(async () => true),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/utils/serp-import", () => ({
  importSerpResult: mocks.importSerpResult,
  importVolumeResult: mocks.importVolumeResult,
}));
vi.mock("#server/utils/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("../../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn().mockImplementation(() => ({
    fetchReadySerpTasks: mocks.fetchReadySerpTasks,
    fetchSerpTaskResult: mocks.fetchSerpTaskResult,
    fetchReadyVolumeTasks: mocks.fetchReadyVolumeTasks,
    fetchVolumeTaskResult: mocks.fetchVolumeTaskResult,
  })),
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.select.mockReturnValue(selectChain([]));
});

describe("processSerpReconcile", () => {
  it("imports every ready SERP task and every ready volume task (sweep 1)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "s-1", tag: "run:1" },
      { id: "s-2", tag: "run:2" },
    ]);
    mocks.fetchReadyVolumeTasks.mockResolvedValueOnce([{ id: "v-1", tag: "" }]);

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-1");
    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-2");
    expect(mocks.fetchVolumeTaskResult).toHaveBeenCalledWith("v-1");
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(2);
    expect(mocks.importVolumeResult).toHaveBeenCalledTimes(1);
    expect(result.tasksReadySerp).toBe(2);
    expect(result.tasksReadyVolume).toBe(1);
  });

  it("continues the sweep when one task_get fails (per-task try/catch)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "bad", tag: "run:1" },
      { id: "good", tag: "run:2" },
    ]);
    mocks.fetchSerpTaskResult.mockImplementationOnce(async () => {
      throw new Error("boom");
    });

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
    expect(result.failures).toBe(1);
  });

  it("directly task_gets stale serp_task_log rows (sweep 2)", async () => {
    mocks.db.select.mockReturnValueOnce(
      selectChain([{ providerTaskId: "stale-task" }]),
    );

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("stale-task");
    expect(result.staleDirect).toBe(1);
  });
});
