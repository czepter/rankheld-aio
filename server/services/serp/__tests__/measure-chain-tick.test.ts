import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listDueChains: vi.fn(),
  withLockedChain: vi.fn(),
  listOpenWithTaskId: vi.fn(),
  findByIds: vi.fn(),
  importSerpResult: vi.fn(async () => ({ ok: true })),
  applyChainStep: vi.fn(),
  loadChainContext: vi.fn(async () => ({
    domains: ["own.example"],
    stillBeSure: true,
  })),
  sendChainQueries: vi.fn(async (queries: unknown[]) => ({
    accepted: queries,
    noTaskId: [],
  })),
  announceToProjects: vi.fn(async () => undefined),
  fetchSerpTaskResult: vi.fn(async () => ({ tasks: [] })),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("#server/infra/sentry", () => ({ captureError: vi.fn() }));
vi.mock("#server/repositories/serp-measurement-chain.repo", () => ({
  listDueChains: mocks.listDueChains,
  withLockedChain: mocks.withLockedChain,
}));
vi.mock("#server/repositories/serp-measurement-query.repo", () => ({
  listOpenWithTaskId: mocks.listOpenWithTaskId,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.findByIds,
}));
vi.mock("#server/services/serp/import", () => ({
  importSerpResult: mocks.importSerpResult,
}));
vi.mock("#server/services/serp/measure-chain", () => ({
  applyChainStep: mocks.applyChainStep,
  loadChainContext: mocks.loadChainContext,
  sendChainQueries: mocks.sendChainQueries,
}));
vi.mock("#server/services/serp/measurement", () => ({
  announceMeasurementToProjects: mocks.announceToProjects,
}));
vi.mock("#server/workers/lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return { fetchSerpTaskResult: mocks.fetchSerpTaskResult };
  }),
}));

const COLLECTING = { id: 9, state: "collecting" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listDueChains.mockResolvedValue([{ id: 9, serpKeywordId: 42 }]);
  mocks.listOpenWithTaskId.mockResolvedValue([]);
  mocks.findByIds.mockResolvedValue([{ id: 42, normalizedKeyword: "kw" }]);
  mocks.applyChainStep.mockResolvedValue({ finalized: null, dispatch: null });
  mocks.withLockedChain.mockImplementation(
    async (
      _id: number,
      fn: (locked: { chain: unknown; tx: unknown }) => Promise<unknown>,
    ) => fn({ chain: COLLECTING, tx: {} }),
  );
});

describe("advanceDueChains", () => {
  it("does nothing without due chains", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.listDueChains.mockResolvedValue([]);

    await expect(advanceDueChains()).resolves.toMatchObject({ due: 0 });
    expect(mocks.withLockedChain).not.toHaveBeenCalled();
  });

  it("counts a chain as due one minute early", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    vi.useFakeTimers({
      now: new Date("2026-11-10T04:05:00Z"),
      toFake: ["Date"],
    });
    await advanceDueChains();
    vi.useRealTimers();

    expect(mocks.listDueChains.mock.calls[0]![0]).toEqual(
      new Date("2026-11-10T04:06:00Z"),
    );
  });

  it("fetches open queries through the shared import before deciding", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.listOpenWithTaskId.mockResolvedValue([
      { id: 5, providerTaskId: "task-5" },
    ]);

    const result = await advanceDueChains();

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("task-5");
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
    expect(result.polled).toBe(1);
    expect(mocks.importSerpResult.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.withLockedChain.mock.invocationCallOrder[0]!,
    );
  });

  it("uses a skip-locked lock so a second tick passes over a held chain", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    await advanceDueChains();

    expect(mocks.withLockedChain).toHaveBeenCalledWith(
      9,
      expect.any(Function),
      { skipLocked: true },
    );
  });

  it("does nothing further when another tick holds the chain", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.withLockedChain.mockResolvedValue(null);

    const result = await advanceDueChains();

    expect(mocks.sendChainQueries).not.toHaveBeenCalled();
    expect(result.dispatched).toBe(0);
  });

  it("sends the reserved queries once, for the right unit", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.applyChainStep.mockResolvedValue({
      finalized: null,
      dispatch: { chainId: 9, queryId: 77, seq: 2 },
    });

    const result = await advanceDueChains();

    expect(mocks.sendChainQueries).toHaveBeenCalledTimes(1);
    expect(mocks.sendChainQueries.mock.calls[0]![0]).toEqual([
      {
        chainId: 9,
        queryId: 77,
        seq: 2,
        unit: { id: 42, normalizedKeyword: "kw" },
      },
    ]);
    expect(result.dispatched).toBe(1);
  });

  it("announces a chain the tick closed", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    const row = { status: "ok" };
    mocks.applyChainStep.mockResolvedValue({ finalized: row, dispatch: null });

    const result = await advanceDueChains();

    expect(mocks.announceToProjects).toHaveBeenCalledWith(row);
    expect(result.finalized).toBe(1);
  });

  it("a failing fetch does not stop the chain from being decided", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.listOpenWithTaskId.mockResolvedValue([
      { id: 5, providerTaskId: "task-5" },
    ]);
    mocks.fetchSerpTaskResult.mockRejectedValueOnce(new Error("timeout"));

    const result = await advanceDueChains();

    expect(result.failures).toBe(1);
    expect(mocks.applyChainStep).toHaveBeenCalledTimes(1);
  });

  it("one broken chain does not stop the next", async () => {
    const { advanceDueChains } = await import("../measure-chain-tick");
    mocks.listDueChains.mockResolvedValue([
      { id: 9, serpKeywordId: 42 },
      { id: 10, serpKeywordId: 43 },
    ]);
    mocks.applyChainStep
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ finalized: null, dispatch: null });

    const result = await advanceDueChains();

    expect(result.failures).toBe(1);
    expect(mocks.applyChainStep).toHaveBeenCalledTimes(2);
  });
});
