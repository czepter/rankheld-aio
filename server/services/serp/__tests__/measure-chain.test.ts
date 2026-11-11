import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listWithProject: vi.fn(),
  listBeSure: vi.fn(),
  listChainsOn: vi.fn(),
  listMeasuredOn: vi.fn(),
  claimChain: vi.fn(),
  withLockedChain: vi.fn(),
  findUnitId: vi.fn(),
  setNextCheckAt: vi.fn(async () => undefined),
  findById: vi.fn(),
  listByChain: vi.fn(),
  recordArrival: vi.fn(),
  insertQuery: vi.fn(async () => 77),
  setProviderTaskId: vi.fn(async () => undefined),
  markSendFailed: vi.fn(async () => undefined),
  recordChainResult: vi.fn(async () => undefined),
  markRetrieved: vi.fn(async () => undefined),
  insertLogRows: vi.fn(async () => undefined),
  announceSerpFetch: vi.fn(async () => undefined),
  announceToProjects: vi.fn(async () => undefined),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listWithProjectBySerpKeywordId: mocks.listWithProject,
  listBeSureSerpKeywordIds: mocks.listBeSure,
}));
vi.mock("#server/repositories/serp-measurement-chain.repo", () => ({
  listUnitIdsWithChainOn: mocks.listChainsOn,
  claimChain: mocks.claimChain,
  withLockedChain: mocks.withLockedChain,
  findUnitId: mocks.findUnitId,
  setNextCheckAt: mocks.setNextCheckAt,
}));
vi.mock("#server/repositories/serp-measurement-query.repo", () => ({
  findById: mocks.findById,
  listByChain: mocks.listByChain,
  recordArrival: mocks.recordArrival,
  insertQuery: mocks.insertQuery,
  setProviderTaskId: mocks.setProviderTaskId,
  markSendFailed: mocks.markSendFailed,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listUnitIdsWithRowOn: mocks.listMeasuredOn,
  recordChainResult: mocks.recordChainResult,
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  markRetrieved: mocks.markRetrieved,
  insertLogRowsIgnoringDuplicates: mocks.insertLogRows,
}));
vi.mock("#server/services/serp/measurement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/services/serp/measurement")>();
  return {
    ...actual,
    announceSerpFetch: mocks.announceSerpFetch,
    announceMeasurementToProjects: mocks.announceToProjects,
  };
});
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return { ...actual, DataForSeoSerpProvider: vi.fn() };
});

const START = new Date("2026-11-10T04:00:00Z");
const CHAIN = {
  id: 9,
  serpKeywordId: 42,
  date: "2026-11-10",
  state: "collecting",
  startedAt: START,
  deadlineAt: new Date(START.getTime() + 115 * 60_000),
  nextCheckAt: new Date(START.getTime() + 20 * 60_000),
};
const QUERY_ROW = { id: 5, chainId: 9, seq: 2 };
const TX = { tx: true };

function measurement(status = "ok") {
  return {
    serpKeywordId: 42,
    date: "2026-11-11",
    status,
    depthRequested: 20,
    depthFetched: 20,
    pagesRequested: 2,
    pagesOk: 2,
    providerTaskId: "task-2",
    retryCount: 0,
    startedAt: new Date("2026-11-10T05:00:00Z"),
    finishedAt: new Date("2026-11-10T05:00:00Z"),
  };
}

function ranking(rank: number) {
  return {
    serpKeywordId: 42,
    date: "2026-11-11",
    items: [{ domain: "own.example", rank, url: "https://own.example/" }],
    providerTaskId: "task-2",
  };
}

function delivered(rank: number, status = "ok") {
  return {
    queryId: 5,
    providerTaskId: "task-2",
    delivered: {
      serpKeywordId: 42,
      ranking: ranking(rank),
      measurement: measurement(status),
      items: [{ domain: "own.example", rank, url: "https://own.example/" }],
      crawledAt: new Date("2026-11-10T04:30:00Z"),
      cost: 0.0012,
      resultCount: 20,
      rawStorageKey: "42/2026-11-10/task-2.json",
    },
  } as never;
}

function storedQuery(seq: number, status: string, rank: number | null) {
  return {
    seq,
    status,
    providerTaskId: `task-${seq}`,
    dispatchedAt: new Date(START.getTime() + (seq - 1) * 20 * 60_000),
    positions: status === "ok" ? { "own.example": rank } : null,
    depthFetched: status === "ok" ? 20 : null,
    errorCode: null,
    payload:
      status === "ok"
        ? { ranking: ranking(rank ?? 21), measurement: measurement() }
        : null,
  };
}

function lockChain(chain: Record<string, unknown> = CHAIN) {
  mocks.withLockedChain.mockImplementation(
    async (
      _id: number,
      fn: (locked: { chain: unknown; tx: unknown }) => Promise<unknown>,
    ) => fn({ chain, tx: TX }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // half an hour into the chain: past the gap, well before the deadline
  vi.useFakeTimers({
    now: new Date(START.getTime() + 30 * 60_000),
    toFake: ["Date"],
  });
  mocks.findById.mockResolvedValue(QUERY_ROW);
  mocks.findUnitId.mockResolvedValue(42);
  mocks.listWithProject.mockResolvedValue([
    { active: true, projectName: "https://own.example" },
    { active: false, projectName: "https://paused.example" },
  ]);
  mocks.listBeSure.mockResolvedValue([{ serpKeywordId: 42 }]);
  mocks.recordArrival.mockResolvedValue(true);
  mocks.listByChain.mockResolvedValue([storedQuery(1, "ok", 5)]);
  lockChain();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("recordChainQueryResult", () => {
  it("stores the query and writes nothing to the measurement before the chain ends", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    await recordChainQueryResult(delivered(5));

    expect(mocks.recordArrival).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        status: "ok",
        costUsd: 0.0012,
        positions: { "own.example": 5 },
        payload: expect.objectContaining({ ranking: expect.anything() }),
      }),
      TX,
    );
    expect(mocks.recordChainResult).not.toHaveBeenCalled();
    expect(mocks.announceToProjects).not.toHaveBeenCalled();
  });

  it("B1: delivered three times, the cost event fires once", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.recordArrival
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false);

    await recordChainQueryResult(delivered(5)); // postback
    await recordChainQueryResult(delivered(5)); // tick
    await recordChainQueryResult(delivered(5)); // stale sweep

    expect(mocks.announceSerpFetch).toHaveBeenCalledTimes(1);
    expect(mocks.announceSerpFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        cost: 0.0012,
        chain: { chainId: 9, seq: 2 },
      }),
    );
  });

  it("B3: a repeated delivery changes no chain state but still closes the task-log row", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.recordArrival.mockResolvedValue(false);

    await recordChainQueryResult(delivered(5));

    expect(mocks.markRetrieved).toHaveBeenCalledWith("task-2", TX);
    expect(mocks.listByChain).not.toHaveBeenCalled();
    expect(mocks.recordChainResult).not.toHaveBeenCalled();
    expect(mocks.announceSerpFetch).not.toHaveBeenCalled();
  });

  it("finalizes on agreement, inside the lock, as one real query of the chain", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.listByChain.mockResolvedValue([
      storedQuery(1, "ok", 5),
      storedQuery(2, "ok", 6),
    ]);

    await recordChainQueryResult(delivered(6));

    expect(mocks.recordChainResult).toHaveBeenCalledTimes(1);
    const [write, executor] = mocks.recordChainResult.mock
      .calls[0] as unknown as [
      Record<string, Record<string, unknown>>,
      unknown,
    ];
    expect(executor).toBe(TX);
    expect(write).toMatchObject({
      chainId: 9,
      outcome: "agreed",
      stopReason: "completed",
      finalSeq: 1,
      providerTaskIds: ["task-1", "task-2"],
    });
    // the day and the start come from the chain, not from the single query
    expect(write.ranking.date).toBe("2026-11-10");
    expect(write.measurement.date).toBe("2026-11-10");
    expect(write.measurement.startedAt).toEqual(START);
    expect(write.measurement.retryCount).toBe(0);
  });

  it("publishes the project events once, after the chain ended", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.listByChain.mockResolvedValue([
      storedQuery(1, "ok", 5),
      storedQuery(2, "ok", 5),
    ]);

    await recordChainQueryResult(delivered(5));

    expect(mocks.announceToProjects).toHaveBeenCalledTimes(1);
  });

  it("rule 15: a result after the end stores no payload and no measurement", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    lockChain({ ...CHAIN, state: "finalized" });

    await recordChainQueryResult(delivered(5));

    expect(mocks.recordArrival).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        payload: null,
        positions: { "own.example": 5 },
      }),
      TX,
    );
    expect(mocks.recordChainResult).not.toHaveBeenCalled();
    expect(mocks.announceSerpFetch).toHaveBeenCalledTimes(1);
    expect(mocks.announceToProjects).not.toHaveBeenCalled();
  });

  it("rule 16: a deleted query only closes its task-log row", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.findById.mockResolvedValue(null);

    await recordChainQueryResult(delivered(5));

    expect(mocks.markRetrieved).toHaveBeenCalledWith("task-2");
    expect(mocks.withLockedChain).not.toHaveBeenCalled();
    expect(mocks.announceSerpFetch).not.toHaveBeenCalled();
  });

  it("records a terminal provider failure as a failed query with no cost", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");

    await recordChainQueryResult({
      queryId: 5,
      providerTaskId: "task-2",
      terminalFailure: {
        depthRequested: 20,
        statusCode: 50000,
        statusMessage: "Internal Error",
      },
    });

    expect(mocks.recordArrival).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        status: "failed",
        costUsd: null,
        payload: null,
      }),
      TX,
    );
    expect(mocks.announceSerpFetch).toHaveBeenCalledWith(
      expect.objectContaining({ cost: null, resultCount: null }),
    );
  });

  it("does not dispatch from a delivery, even when the next query is due", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    vi.useFakeTimers({
      now: new Date(START.getTime() + 25 * 60_000),
      toFake: ["Date"],
    });
    mocks.listByChain.mockResolvedValue([storedQuery(1, "ok", 5)]);

    await recordChainQueryResult(delivered(5));
    vi.useRealTimers();

    expect(mocks.insertQuery).not.toHaveBeenCalled();
    expect(mocks.setNextCheckAt).not.toHaveBeenCalled();
  });
});

describe("no_result", () => {
  it("writes a failed day row with the failure reason", async () => {
    const { recordChainQueryResult } = await import("../measure-chain");
    mocks.listByChain.mockResolvedValue([
      { ...storedQuery(1, "failed", null), errorCode: "provider_error" },
      storedQuery(2, "empty", null),
      storedQuery(3, "failed", null),
    ]);

    await recordChainQueryResult(delivered(5, "empty"));

    const [write] = mocks.recordChainResult.mock.calls[0] as unknown as [
      Record<string, Record<string, unknown>>,
    ];
    expect(write).toMatchObject({
      outcome: "no_result",
      stopReason: "budget",
      finalSeq: null,
      ranking: null,
    });
    expect(write.measurement).toMatchObject({
      status: "failed",
      errorCode: "provider_error",
      providerTaskId: null,
      retryCount: 3,
    });
  });
});

describe("applyChainStep on the tick", () => {
  it("reserves the next query in the lock and moves the check", async () => {
    const { applyChainStep } = await import("../measure-chain");
    vi.useFakeTimers({
      now: new Date(START.getTime() + 25 * 60_000),
      toFake: ["Date"],
    });
    const result = await applyChainStep(
      CHAIN as never,
      { domains: ["own.example"], stillBeSure: true },
      TX as never,
      "tick",
    );
    vi.useRealTimers();

    expect(result.dispatch).toEqual({ chainId: 9, queryId: 77, seq: 2 });
    expect(mocks.insertQuery).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: 9, seq: 2 }),
      TX,
    );
    expect(mocks.setNextCheckAt).toHaveBeenCalledWith(
      9,
      new Date(START.getTime() + 45 * 60_000),
      TX,
    );
  });
});

function unit(id: number) {
  return {
    id,
    normalizedKeyword: `kw-${id}`,
    locationCode: 2276,
    languageCode: "de",
    device: "desktop",
  } as never;
}

describe("splitByMeasureMode", () => {
  const NOW = new Date("2026-11-10T04:00:01Z");

  it("rule 1: a be_sure unit without chain and without a row starts a chain", async () => {
    const { splitByMeasureMode } = await import("../measure-chain");
    mocks.listBeSure.mockResolvedValue([{ serpKeywordId: 1 }]);
    mocks.listChainsOn.mockResolvedValue([]);
    mocks.listMeasuredOn.mockResolvedValue([]);

    const split = await splitByMeasureMode([unit(1), unit(2)], NOW);

    expect(split.chainRows.map((row) => (row as { id: number }).id)).toEqual([
      1,
    ]);
    expect(split.singleRows.map((row) => (row as { id: number }).id)).toEqual([
      2,
    ]);
    expect(split.skippedChain).toBe(0);
    expect(mocks.listChainsOn).toHaveBeenCalledWith([1, 2], "2026-11-10");
  });

  it("rule 2: an existing chain skips the unit, whatever the mode now is", async () => {
    const { splitByMeasureMode } = await import("../measure-chain");
    mocks.listBeSure.mockResolvedValue([]);
    mocks.listChainsOn.mockResolvedValue([{ serpKeywordId: 2 }]);
    mocks.listMeasuredOn.mockResolvedValue([]);

    const split = await splitByMeasureMode([unit(2)], NOW);

    expect(split.chainRows).toEqual([]);
    expect(split.singleRows).toEqual([]);
    expect(split.skippedChain).toBe(1);
  });

  it("rule 3: a be_sure unit already measured today stays on the single path", async () => {
    const { splitByMeasureMode } = await import("../measure-chain");
    mocks.listBeSure.mockResolvedValue([{ serpKeywordId: 3 }]);
    mocks.listChainsOn.mockResolvedValue([]);
    mocks.listMeasuredOn.mockResolvedValue([{ serpKeywordId: 3 }]);

    const split = await splitByMeasureMode([unit(3)], NOW);

    expect(split.chainRows).toEqual([]);
    expect(split.singleRows.map((row) => (row as { id: number }).id)).toEqual([
      3,
    ]);
  });
});

describe("startChains", () => {
  const NOW = new Date("2026-11-10T04:00:01Z");
  const options = (enqueue: ReturnType<typeof vi.fn>) => ({
    runCuid: "run",
    provider: { enqueue } as never,
    now: NOW,
  });

  it("B3: sends the first query with its tag and writes a task-log row", async () => {
    const { startChains } = await import("../measure-chain");
    mocks.claimChain.mockResolvedValue({ chainId: 9, queryId: 5 });
    const enqueue = vi.fn(async () => [{ providerTaskId: "task-1" }]);

    const result = await startChains([unit(42)], options(enqueue));

    expect(enqueue).toHaveBeenCalledWith([
      expect.objectContaining({ tag: "run:42:mq5", keyword: "kw-42" }),
    ]);
    expect(mocks.setProviderTaskId).toHaveBeenCalledWith(5, "task-1");
    expect(mocks.insertLogRows).toHaveBeenCalledWith([
      { serpKeywordId: 42, providerTaskId: "task-1" },
    ]);
    expect(result).toEqual({
      enqueued: 1,
      lostClaims: 0,
      acceptedIds: [42],
      droppedIds: [],
    });
    expect(mocks.claimChain).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-11-10",
        startedAt: NOW,
        deadlineAt: new Date(NOW.getTime() + 115 * 60_000),
        nextCheckAt: new Date(NOW.getTime() + 20 * 60_000),
      }),
    );
  });

  it("sends nothing for a unit that lost the claim", async () => {
    const { startChains } = await import("../measure-chain");
    mocks.claimChain.mockResolvedValue(null);
    const enqueue = vi.fn(async () => []);

    const result = await startChains([unit(42)], options(enqueue));

    expect(enqueue).not.toHaveBeenCalled();
    expect(result.lostClaims).toBe(1);
  });

  it("ends the chain as not_started when the first query got no task id", async () => {
    const { startChains } = await import("../measure-chain");
    mocks.claimChain.mockResolvedValue({ chainId: 9, queryId: 5 });
    const enqueue = vi.fn(async () => [{ providerTaskId: null }]);

    const result = await startChains([unit(42)], options(enqueue));

    expect(mocks.recordChainResult).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: 9,
        outcome: "not_started",
        stopReason: null,
        measurement: null,
      }),
      TX,
    );
    expect(result.droppedIds).toEqual([42]);
    expect(result.acceptedIds).toEqual([]);
  });

  it("uses up the slot on an HTTP failure without throwing or retrying", async () => {
    const { startChains } = await import("../measure-chain");
    mocks.claimChain.mockResolvedValue({ chainId: 9, queryId: 5 });
    const enqueue = vi.fn(async () => {
      throw new Error("502");
    });

    const result = await startChains([unit(42)], options(enqueue));

    expect(mocks.markSendFailed).toHaveBeenCalledWith(5, "provider_error");
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.recordChainResult).not.toHaveBeenCalled();
    expect(result.enqueued).toBe(0);
  });
});
