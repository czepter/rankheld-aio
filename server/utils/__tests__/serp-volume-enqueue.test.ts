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
      // RE-RECORDED: this used to assert `attempts: 3` restated at the call
      // site. serp-volume dispatches billable DataForSEO tasks, so its retry
      // policy now lives on the queue and is deliberately 2 — see
      // server/workers/queues.ts and the policy test in
      // server/workers/queues.test.ts.
      { serpKeywordIds: [3, 4], triggeredBy: "keyword-added" },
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
