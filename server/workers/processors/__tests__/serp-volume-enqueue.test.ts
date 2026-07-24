import { describe, expect, it, vi } from "vitest";

import { processSerpVolumeEnqueue } from "../serp-volume-enqueue";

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
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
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
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(selectPending).toHaveBeenCalledWith([7, 8]);
  });

  it("does not call the provider when nothing is pending", async () => {
    const enqueueVolume = vi.fn(async () => []);
    const selectPending = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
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
      { selectPendingVolumeUnits: selectPending, provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1500 });
    expect(enqueueVolume).toHaveBeenCalledTimes(2);
    expect(enqueueVolume.mock.calls[0][0]).toHaveLength(1000);
    expect(enqueueVolume.mock.calls[1][0]).toHaveLength(500);
  });
});
