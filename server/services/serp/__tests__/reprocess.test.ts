import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateRankingPayloadExtras: vi.fn(async () => undefined),
  storageGetItem: vi.fn(),
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  updateRankingPayloadExtras: mocks.updateRankingPayloadExtras,
}));
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ getItem: mocks.storageGetItem }),
}));

const { reprocessStoredRawPayload } = await import("../reprocess");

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

    expect(result).toEqual({ ok: true });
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

    expect(result).toEqual({ ok: true });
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
