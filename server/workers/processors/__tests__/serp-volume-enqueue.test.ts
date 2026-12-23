import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "#server/services/provider/errors";
import type { VolumeGroupPlan } from "#server/services/provider/task-ledger";
import type { VolumeFetchInput } from "../../lib/serp/provider";

import { processSerpVolumeEnqueue } from "../serp-volume-enqueue";

const ledger = vi.hoisted(() => ({
  posted: vi.fn(async () => ({ complete: true })),
  unconfirmed: vi.fn(async () => ({ complete: true })),
}));

vi.mock("#server/services/provider/task-ledger", () => ({
  recordPostedVolumeTasks: ledger.posted,
  recordUnconfirmedVolumeBatch: ledger.unconfirmed,
}));

const admitAll = async (batch: readonly VolumeFetchInput[]) => ({
  postable: [...batch],
  payersByGroup: new Map<string, VolumeGroupPlan>(),
  markPosted: () => undefined,
  settle: async () => undefined,
  finish: async () => undefined,
});

const unit = (k: string, loc = 2276, lang = "de") => ({
  normalizedKeyword: k,
  locationCode: loc,
  languageCode: lang,
});

describe("processSerpVolumeEnqueue", () => {
  beforeEach(() => {
    ledger.unconfirmed.mockClear();
  });

  it("enqueues pending units as volume fetch inputs", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => [unit("seo tool"), unit("seo")]);

    const result = await processSerpVolumeEnqueue(
      { data: { triggeredBy: "daily-cron" } },
      {
        selectPendingVolumeUnits: selectPending,
        provider: { enqueueVolume },
        planBatch: admitAll,
      },
    );

    expect(selectPending).toHaveBeenCalledWith(undefined);
    expect(result).toEqual({ enqueued: 2, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledWith([
      { keyword: "seo tool", locationCode: 2276, languageCode: "de" },
      { keyword: "seo", locationCode: 2276, languageCode: "de" },
    ]);
  });

  it("passes explicit serpKeywordIds to the pending selector", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => [unit("seo tool")]);

    await processSerpVolumeEnqueue(
      { data: { serpKeywordIds: [7, 8] } },
      {
        selectPendingVolumeUnits: selectPending,
        provider: { enqueueVolume },
        planBatch: admitAll,
      },
    );

    expect(selectPending).toHaveBeenCalledWith([7, 8]);
  });

  it("does not call the provider when nothing is pending", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: selectPending,
        provider: { enqueueVolume },
        planBatch: admitAll,
      },
    );

    expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).not.toHaveBeenCalled();
  });

  it("batches inputs in chunks of at most 1000", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const many = Array.from({ length: 1500 }, (_, i) => unit(`kw-${i}`));
    const selectPending = vi.fn(async () => many);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: selectPending,
        provider: { enqueueVolume },
        planBatch: admitAll,
      },
    );

    expect(result).toEqual({ enqueued: 1500, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledTimes(2);
    expect(enqueueVolume.mock.calls[0][0]).toHaveLength(1000);
    expect(enqueueVolume.mock.calls[1][0]).toHaveLength(500);
  });

  it("posts only the groups the spend guard admits and releases through finish", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const finish = vi.fn(async () => undefined);
    const planBatch = vi.fn(async (batch: readonly VolumeFetchInput[]) => ({
      ...(await admitAll(batch)),
      // The guard refuses the second location.
      postable: batch.filter((input) => input.locationCode === 2276),
      finish,
    }));
    const selectPending = vi.fn(async () => [
      unit("a", 2276),
      unit("b", 2840, "en"),
    ]);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: selectPending,
        provider: { enqueueVolume },
        planBatch,
      },
    );

    expect(planBatch).toHaveBeenCalledTimes(1);
    expect(enqueueVolume).toHaveBeenCalledWith([
      { keyword: "a", locationCode: 2276, languageCode: "de" },
    ]);
    expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("does not call the provider when the guard admits nothing", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const finish = vi.fn(async () => undefined);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: async () => [unit("a")],
        provider: { enqueueVolume },
        planBatch: async (batch) => ({
          ...(await admitAll(batch)),
          postable: [],
          finish,
        }),
      },
    );

    expect(enqueueVolume).not.toHaveBeenCalled();
    expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("books a batch that timed out once, stops, and hands the untried batches to a follow-up with their ids", async () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({
      ...unit(`kw-${i}`),
      serpKeywordIds: [i + 1],
    }));
    const enqueueVolume = vi.fn(async () => {
      throw new ProviderError("provider_timeout", "slow", null, true);
    });
    const scheduler = vi.fn(async () => undefined);
    const finish = vi.fn(async () => undefined);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: async () => many,
        provider: { enqueueVolume },
        planBatch: async (batch) => ({ ...(await admitAll(batch)), finish }),
        scheduler,
      },
    );

    // One attempt and one booking, however many batches are left.
    expect(enqueueVolume).toHaveBeenCalledTimes(1);
    expect(ledger.unconfirmed).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ enqueued: 0, unconfirmed: 1000, deferred: 1500 });
    expect(finish).toHaveBeenCalledTimes(1);
    const [queue, ids, followUp] = scheduler.mock.calls[0] as unknown as [
      string,
      number[],
      number,
    ];
    expect(queue).toBe("serp-volume");
    expect(followUp).toBe(1);
    expect(ids).toHaveLength(1500);
    expect(ids[0]).toBe(1001);
  });

  it("does not defer past the follow-up limit", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({
      ...unit(`kw-${i}`),
      serpKeywordIds: [i + 1],
    }));
    const scheduler = vi.fn(async () => undefined);
    const { MAX_FOLLOW_UPS } = await import("#server/services/serp/follow-up");

    const result = await processSerpVolumeEnqueue(
      { data: { followUp: MAX_FOLLOW_UPS } },
      {
        selectPendingVolumeUnits: async () => many,
        provider: {
          enqueueVolume: async () => {
            throw new ProviderError("provider_timeout", "slow", null, true);
          },
        },
        planBatch: admitAll,
        scheduler,
      },
    );

    expect(scheduler).not.toHaveBeenCalled();
    expect(result.deferred).toBe(0);
  });

  it("still fails a batch that cannot have been billed so the queue retries it", async () => {
    await expect(
      processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [unit("a")],
          provider: {
            enqueueVolume: async () => {
              throw new ProviderError(
                "provider_failed",
                "refused",
                null,
                false,
              );
            },
          },
          planBatch: admitAll,
        },
      ),
    ).rejects.toMatchObject({ code: "provider_failed" });
    expect(ledger.unconfirmed).not.toHaveBeenCalled();
  });

  it("fails the run when the provider refuses every group, charging nothing", async () => {
    const markPosted = vi.fn();
    const enqueueVolumeDetailed = vi.fn(async () => ({
      tasks: [],
      rejected: [{ keywords: ["a"], statusCode: 40210 }],
    }));

    await expect(
      processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [unit("a")],
          provider: { enqueueVolume: vi.fn(), enqueueVolumeDetailed },
          planBatch: async (batch) => ({
            ...(await admitAll(batch)),
            markPosted,
          }),
        },
      ),
    ).rejects.toMatchObject({ code: "provider_out_of_balance" });

    expect(markPosted).not.toHaveBeenCalled();
    expect(ledger.unconfirmed).not.toHaveBeenCalled();
  });

  it("succeeds when only some groups are refused, and counts the accepted keywords", async () => {
    const result = await processSerpVolumeEnqueue(
      { data: {} },
      {
        selectPendingVolumeUnits: async () => [
          unit("a"),
          unit("b", 2840, "en"),
        ],
        provider: {
          enqueueVolume: vi.fn(),
          enqueueVolumeDetailed: async () => ({
            tasks: [
              {
                providerTaskId: "t",
                costUsd: 0.06,
                locationCode: 2276,
                languageCode: "de",
                keywords: ["a"],
              },
            ],
            rejected: [{ keywords: ["b"], statusCode: 40501 }],
          }),
        },
        planBatch: admitAll,
      },
    );

    expect(result).toMatchObject({ enqueued: 1 });
  });
});
