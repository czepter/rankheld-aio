import { describe, expect, it, vi } from "vitest";

const add = vi.fn(async () => undefined);
vi.mock("#server/workers/queues", () => ({
  queues: { serpVolume: { add } },
}));

describe("enqueueVolumeFirstMeasurement", () => {
  it("enqueues a serp-volume job carrying the ids", async () => {
    const { enqueueVolumeFirstMeasurement } = await import(
      "../serp-volume-enqueue"
    );
    await enqueueVolumeFirstMeasurement([3, 4]);
    expect(add).toHaveBeenCalledWith(
      expect.stringContaining("volume-first-"),
      { serpKeywordIds: [3, 4], triggeredBy: "keyword-added" },
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it("no-ops on an empty id list", async () => {
    add.mockClear();
    const { enqueueVolumeFirstMeasurement } = await import(
      "../serp-volume-enqueue"
    );
    await enqueueVolumeFirstMeasurement([]);
    expect(add).not.toHaveBeenCalled();
  });
});
