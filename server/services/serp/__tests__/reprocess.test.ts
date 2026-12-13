import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateRankingPayloadExtras: vi.fn(async () => undefined),
  findProviderRefs: vi.fn(
    async (): Promise<{
      providerTaskId: string | null;
      rawStorageKey: string | null;
    } | null> => null,
  ),
  upsertRanking: vi.fn(async () => undefined),
  recordMeasuredResult: vi.fn(async () => undefined),
  recordFailedResult: vi.fn(async () => undefined),
  storageGetItem: vi.fn(),
  storageSetItem: vi.fn(async () => undefined),
  fetchSerpTaskResult: vi.fn(),
  resolveGotoPayload: vi.fn(),
  resolveSerpKeywordId: vi.fn(async (): Promise<number | null> => 42),
  isRankheldOwnedTask: vi.fn(async (_payload: unknown) => true),
}));

// Own positions are stored with the ranking; their computation is covered in
// own-positions.test.ts and the write-path itests.
vi.mock("#server/services/serp/own-positions", () => ({
  ownPositionRowsForRanking: async () => [],
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  updateRankingPayloadExtras: mocks.updateRankingPayloadExtras,
  findProviderRefs: mocks.findProviderRefs,
  upsertRanking: mocks.upsertRanking,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  recordMeasuredResult: mocks.recordMeasuredResult,
  recordFailedResult: mocks.recordFailedResult,
}));
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({
    getItem: mocks.storageGetItem,
    setItem: mocks.storageSetItem,
  }),
}));
// The real logger validates the whole server env on first use.
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../import", () => ({
  isRankheldOwnedTask: mocks.isRankheldOwnedTask,
  resolveGotoPayload: mocks.resolveGotoPayload,
  resolveSerpKeywordId: mocks.resolveSerpKeywordId,
}));
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return {
    ...actual,
    DataForSeoSerpProvider: vi.fn(function () {
      return { fetchSerpTaskResult: mocks.fetchSerpTaskResult };
    }),
  };
});

const { reprocessStoredRawPayload, repairGotoRankingsByProviderId } =
  await import("../reprocess");

const RAW_PAYLOAD = {
  tasks: [
    {
      id: "task-1",
      tag: "run:42",
      result: [
        {
          items: [
            {
              type: "organic",
              rank_group: 1,
              url: "https://mine.example/a",
              domain: "mine.example",
              title: "Mine",
              description: "A snippet",
            },
          ],
        },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reprocessStoredRawPayload", () => {
  it("re-parses the raw payload and updates only the derived columns", async () => {
    mocks.storageGetItem.mockResolvedValue(JSON.stringify(RAW_PAYLOAD));

    const result = await reprocessStoredRawPayload({
      serpKeywordId: 42,
      date: "2026-07-01",
      rawStorageKey: "42/2026-07-01/task-1.json",
    });

    expect(result).toEqual({ ok: true, compareSites: false });
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
    const call = mocks.updateRankingPayloadExtras.mock.calls[0]![0];
    expect(call).toMatchObject({
      serpKeywordId: 42,
      date: "2026-07-01",
      topDomain: "mine.example",
      topDomainRank: 1,
    });
    expect(call.items[0]).toMatchObject({ description: "A snippet" });
    // Must not touch fetchedAt/providerTaskId/rawStorageKey — those columns
    // don't even appear in the call, which is the contract this asserts.
    expect(call).not.toHaveProperty("fetchedAt");
    expect(call).not.toHaveProperty("providerTaskId");
    expect(call).not.toHaveProperty("rawStorageKey");
  });

  it("tolerates a driver that returns an already-parsed object", async () => {
    mocks.storageGetItem.mockResolvedValue(RAW_PAYLOAD);

    const result = await reprocessStoredRawPayload({
      serpKeywordId: 42,
      date: "2026-07-01",
      rawStorageKey: "42/2026-07-01/task-1.json",
    });

    expect(result).toEqual({ ok: true, compareSites: false });
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
  });

  it("returns raw-missing when storage has no value for the key", async () => {
    mocks.storageGetItem.mockResolvedValue(null);

    const result = await reprocessStoredRawPayload({
      serpKeywordId: 42,
      date: "2026-07-01",
      rawStorageKey: "42/2026-07-01/missing.json",
    });

    expect(result).toEqual({ ok: false, reason: "raw-missing" });
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });

  it("returns parse-error for malformed JSON without touching the DB", async () => {
    mocks.storageGetItem.mockResolvedValue("{not valid json");

    const result = await reprocessStoredRawPayload({
      serpKeywordId: 42,
      date: "2026-07-01",
      rawStorageKey: "42/2026-07-01/bad.json",
    });

    expect(result).toEqual({ ok: false, reason: "parse-error" });
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });
});

describe("repairGotoRankingsByProviderId", () => {
  const GOTO =
    "https://google.com/goto?url=https%3A%2F%2Fwww.example.com%2Fseo";

  function payloadWith(
    url: string,
    domain: string,
    overrides: { statusCode?: number; datetime?: string | null } = {},
  ) {
    return {
      tasks: [
        {
          id: "task-1",
          tag: "run:42",
          status_code: overrides.statusCode ?? 20000,
          status_message: "Ok.",
          result: [
            {
              ...(overrides.datetime === null
                ? {}
                : {
                    datetime:
                      overrides.datetime ?? "2026-10-30 04:00:00 +00:00",
                  }),
              items: [
                {
                  type: "organic",
                  rank_group: 1,
                  url,
                  domain,
                  title: "Example",
                },
              ],
            },
          ],
        },
      ],
    };
  }

  const gotoPayload = () => payloadWith(GOTO, "google.com");
  const resolvedPayload = () =>
    payloadWith("https://www.example.com/seo", "www.example.com");

  beforeEach(() => {
    mocks.fetchSerpTaskResult.mockResolvedValue(gotoPayload());
    mocks.resolveGotoPayload.mockResolvedValue(resolvedPayload());
    mocks.resolveSerpKeywordId.mockResolvedValue(42);
    mocks.isRankheldOwnedTask.mockResolvedValue(true);
    mocks.findProviderRefs.mockResolvedValue({
      providerTaskId: "task-1",
      rawStorageKey: "42/2026-10-30/task-1.json",
    });
  });

  it("rewrites only the derived columns with the resolved domain and stores the resolved raw copy", async () => {
    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      {
        taskId: "task-1",
        ok: true,
        serpKeywordId: 42,
        date: "2026-10-30",
        rawUpdated: true,
      },
    ]);
    expect(mocks.findProviderRefs).toHaveBeenCalledWith(42, "2026-10-30");
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
    const call = mocks.updateRankingPayloadExtras.mock.calls[0]![0];
    expect(call).toMatchObject({
      serpKeywordId: 42,
      date: "2026-10-30",
      topDomain: "www.example.com",
      topDomainRank: 1,
    });
    expect(call.items[0]).toMatchObject({
      url: "https://www.example.com/seo",
      domain: "www.example.com",
    });
    expect(call).not.toHaveProperty("fetchedAt");
    expect(call).not.toHaveProperty("providerTaskId");
    expect(call).not.toHaveProperty("rawStorageKey");
    expect(mocks.storageSetItem).toHaveBeenCalledWith(
      "42/2026-10-30/task-1.json",
      JSON.stringify(resolvedPayload()),
    );
  });

  it.each([
    ["a finished task", 20000],
    ["a task with an error status", 40501],
  ])("reports foreign-task for %s and writes nothing", async (_name, code) => {
    const payload = payloadWith(GOTO, "google.com", { statusCode: code });
    mocks.fetchSerpTaskResult.mockResolvedValue(payload);
    mocks.isRankheldOwnedTask.mockResolvedValue(false);

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "foreign-task" },
    ]);
    expect(mocks.isRankheldOwnedTask).toHaveBeenCalledWith(payload);
    // the goto audit event is written inside resolveGotoPayload
    expect(mocks.resolveGotoPayload).not.toHaveBeenCalled();
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("keeps going after a foreign id", async () => {
    mocks.isRankheldOwnedTask.mockResolvedValueOnce(false);

    const results = await repairGotoRankingsByProviderId(["foreign", "task-1"]);

    expect(results[0]).toEqual({
      taskId: "foreign",
      ok: false,
      reason: "foreign-task",
    });
    expect(results[1]).toMatchObject({ taskId: "task-1", ok: true });
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
  });

  it("never upserts or records a measurement", async () => {
    await repairGotoRankingsByProviderId(["task-1"]);

    expect(mocks.upsertRanking).not.toHaveBeenCalled();
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
  });

  it("skips the raw copy when the row has no rawStorageKey", async () => {
    mocks.findProviderRefs.mockResolvedValue({
      providerTaskId: "task-1",
      rawStorageKey: null,
    });

    const [result] = await repairGotoRankingsByProviderId(["task-1"]);

    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty("rawUpdated");
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("keeps ok with rawUpdated false when the raw write fails", async () => {
    mocks.storageSetItem.mockRejectedValueOnce(new Error("disk full"));

    const [result] = await repairGotoRankingsByProviderId(["task-1"]);

    expect(result).toMatchObject({ ok: true, rawUpdated: false });
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
  });

  it("reports no-goto without calling the converter or writing", async () => {
    mocks.fetchSerpTaskResult.mockResolvedValue(resolvedPayload());

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "no-goto" },
    ]);
    expect(mocks.resolveGotoPayload).not.toHaveBeenCalled();
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("reports not-ready with the provider message and writes nothing", async () => {
    mocks.fetchSerpTaskResult.mockResolvedValue({
      tasks: [
        { id: "task-1", status_code: 40602, status_message: "Task In Queue." },
      ],
    });

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      {
        taskId: "task-1",
        ok: false,
        reason: "not-ready",
        error: "Task In Queue.",
      },
    ]);
    expect(mocks.resolveGotoPayload).not.toHaveBeenCalled();
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });

  it("reports unresolved and writes nothing when goto links survive the converter", async () => {
    mocks.resolveGotoPayload.mockResolvedValue(gotoPayload());

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "unresolved" },
    ]);
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("reports unresolved-tag when no serp keyword matches", async () => {
    mocks.resolveSerpKeywordId.mockResolvedValue(null);

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "unresolved-tag" },
    ]);
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });

  it("reports no-date instead of falling back to today", async () => {
    mocks.resolveGotoPayload.mockResolvedValue(
      payloadWith("https://www.example.com/seo", "www.example.com", {
        datetime: null,
      }),
    );

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "no-date" },
    ]);
    expect(mocks.findProviderRefs).not.toHaveBeenCalled();
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });

  it("reports row-missing when no ranking row exists for the day", async () => {
    mocks.findProviderRefs.mockResolvedValue(null);

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "row-missing" },
    ]);
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
  });

  it("reports superseded when a later crawl owns the row", async () => {
    mocks.findProviderRefs.mockResolvedValue({
      providerTaskId: "task-2",
      rawStorageKey: "42/2026-10-30/task-2.json",
    });

    const results = await repairGotoRankingsByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, reason: "superseded" },
    ]);
    expect(mocks.updateRankingPayloadExtras).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("keeps going after a converter failure on one id", async () => {
    mocks.resolveGotoPayload
      .mockRejectedValueOnce(new Error("converter down"))
      .mockResolvedValueOnce(resolvedPayload());

    const results = await repairGotoRankingsByProviderId(["bad", "task-1"]);

    expect(results[0]).toEqual({
      taskId: "bad",
      ok: false,
      error: "converter down",
    });
    expect(results[1]).toMatchObject({ taskId: "task-1", ok: true });
    expect(mocks.updateRankingPayloadExtras).toHaveBeenCalledTimes(1);
  });

  it("dedupes ids and caps the batch at 50", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `task-${i % 55}`);

    const results = await repairGotoRankingsByProviderId(ids);

    expect(results).toHaveLength(50);
    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledTimes(50);
  });
});
