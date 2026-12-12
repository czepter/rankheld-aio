import { UnrecoverableError } from "bullmq";
import { describe, expect, it, vi } from "vitest";

import { ProviderError } from "#server/services/provider/errors";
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
  payersByGroup: new Map<string, ReadonlySet<number>>(),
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
    expect(result).toEqual({ enqueued: 2 });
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

    expect(result).toEqual({ enqueued: 0 });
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

    expect(result).toEqual({ enqueued: 1500 });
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
    expect(result).toEqual({ enqueued: 1 });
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
    expect(result).toEqual({ enqueued: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("never retries a batch that timed out: the job fails for good", async () => {
    const enqueueVolume = vi.fn(async () => {
      throw new ProviderError("provider_timeout", "slow", null, true);
    });

    await expect(
      processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [unit("a")],
          provider: { enqueueVolume },
          planBatch: admitAll,
        },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    // The money that may have been spent is booked once, not lost.
    expect(ledger.unconfirmed).toHaveBeenCalledTimes(1);
  });
});
