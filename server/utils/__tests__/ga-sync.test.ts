import { afterEach, describe, expect, it, vi } from "vitest";

const add = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/queues", () => ({
  queues: { gaBackfill: { add }, gaIncremental: { add: vi.fn() } },
}));

const { enqueueGaBackfill, GA_REFETCH_DELAY_MS } = await import("../ga-sync");

describe("enqueueGaBackfill", () => {
  const args = { analyticsSourceId: 5, projectId: 1 };
  afterEach(() => {
    vi.useRealTimers();
    add.mockClear();
  });

  it("makes one job of a double click", async () => {
    vi.useFakeTimers({ now: new Date("2026-07-15T12:00:10Z") });
    await enqueueGaBackfill(args);
    vi.advanceTimersByTime(1_000);
    await enqueueGaBackfill(args);

    const [first, second] = add.mock.calls.map((call) => call[2]);
    expect(first.jobId).toBe(second.jobId);
    expect(first.delay).toBeUndefined();
  });

  it("gives a refetch its own job that waits for the lock", async () => {
    vi.useFakeTimers({ now: new Date("2026-07-15T12:00:10Z") });
    await enqueueGaBackfill(args);
    await enqueueGaBackfill({ ...args, refetch: true });

    const [[, , connect], [, data, refetch]] = add.mock.calls as [
      [string, unknown, { jobId: string }],
      [string, unknown, { jobId: string; delay: number }],
    ];
    expect(refetch.jobId).not.toBe(connect.jobId);
    expect(refetch.jobId).not.toContain(":");
    expect(refetch.delay).toBe(GA_REFETCH_DELAY_MS);
    expect(data).toEqual(args);
  });
});
