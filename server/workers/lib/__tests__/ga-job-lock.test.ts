import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  eval: vi.fn(),
  runAnalyticsSyncJob: vi.fn(),
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({ set: mocks.set, eval: mocks.eval }),
}));
vi.mock("#server/services/analytics/jobs", () => ({
  runAnalyticsSyncJob: mocks.runAnalyticsSyncJob,
}));
vi.mock("#server/services/events/project-events", () => ({
  createErrorEvent: (message: string) => ({ message }),
  publishProjectEvent: vi.fn(),
}));
vi.mock("../ga-auth-expired-notification", () => ({
  notifyGaAuthExpired: vi.fn(),
}));
vi.mock("../job-logger", () => {
  const log = { info: vi.fn(), error: vi.fn(), child: () => log };
  return { jobLogger: () => log };
});

const { processGaJob } = await import("../ga-job");

const job = {
  id: "job-1",
  data: { analyticsSourceId: 5, projectId: 1 },
};

describe("processGaJob lock", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the id a job queued before the rename carries", async () => {
    mocks.set.mockResolvedValue("OK");
    mocks.runAnalyticsSyncJob.mockResolvedValue({
      status: "completed",
      result: { dailyRows: 0, landingPageRows: 0 },
    });

    await processGaJob("incremental", {
      id: "job-2",
      data: { projectGaPropertyId: 7, projectId: 1 },
    });

    expect(mocks.set.mock.calls[0]![0]).toBe("ga-sync-lock:7");
    expect(mocks.runAnalyticsSyncJob).toHaveBeenCalledWith("incremental", {
      analyticsSourceId: 7,
      projectId: 1,
    });
  });

  it("releases the lock with the token it set", async () => {
    mocks.set.mockResolvedValue("OK");
    mocks.runAnalyticsSyncJob.mockResolvedValue({
      status: "completed",
      result: { dailyRows: 1, landingPageRows: 1 },
    });

    await processGaJob("backfill", job);

    const token = mocks.set.mock.calls[0]![1] as string;
    expect(token.startsWith("job-1:")).toBe(true);
    // The compare-and-delete script gets the same token as ARGV[1].
    expect(mocks.eval).toHaveBeenCalledTimes(1);
    const [script, keys, key, arg] = mocks.eval.mock.calls[0]!;
    expect(script).toContain('redis.call("get", KEYS[1]) == ARGV[1]');
    expect(keys).toBe(1);
    expect(key).toBe("ga-sync-lock:5");
    expect(arg).toBe(token);
  });

  it("releases the lock when the job fails", async () => {
    mocks.set.mockResolvedValue("OK");
    mocks.runAnalyticsSyncJob.mockRejectedValue(new Error("boom"));

    await expect(processGaJob("backfill", job)).rejects.toThrow("boom");
    expect(mocks.eval).toHaveBeenCalledTimes(1);
  });

  it("does not touch a lock it never got", async () => {
    mocks.set.mockResolvedValue(null);
    const result = await processGaJob("incremental", job);
    expect(result).toEqual({ status: "skipped", reason: "lock_exists" });
    expect(mocks.eval).not.toHaveBeenCalled();
    expect(mocks.runAnalyticsSyncJob).not.toHaveBeenCalled();
  });
});
