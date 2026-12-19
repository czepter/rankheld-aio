import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BingClientError } from "#server/services/bing/errors";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  eval: vi.fn(),
  runBingSyncJob: vi.fn(),
  publish: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({ set: mocks.set, eval: mocks.eval }),
}));
vi.mock("#server/services/bing/sync-job", () => ({
  runBingSyncJob: mocks.runBingSyncJob,
}));
vi.mock("#server/services/events/project-events", () => ({
  createErrorEvent: (message: string) => ({ type: "error", message }),
  publishProjectEvent: mocks.publish,
}));
vi.mock("../bing-auth-expired-notification", () => ({
  notifyBingAuthExpired: mocks.notify,
}));
vi.mock("../job-logger", () => {
  const log = { info: vi.fn(), error: vi.fn(), child: () => log };
  return { jobLogger: () => log };
});

const { processBingJob } = await import("../bing-job");

const job = {
  id: "job-1",
  data: { projectId: 1, siteId: 5, trigger: "scheduled" as const },
};

describe("processBingJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue("OK");
    mocks.runBingSyncJob.mockResolvedValue({
      status: "completed",
      result: { status: "ok", rowsWritten: 3, datasets: {} },
    });
  });

  it("takes a lock per site, runs the sync with the job's trigger and releases the lock with its own token", async () => {
    expect(await processBingJob(job)).toEqual({ status: "completed" });

    const [key, token, ex, ttl, nx] = mocks.set.mock.calls[0]!;
    expect(key).toBe("bing-sync-lock:5");
    expect((token as string).startsWith("job-1:")).toBe(true);
    expect([ex, ttl, nx]).toEqual(["EX", 1800, "NX"]);
    expect(mocks.runBingSyncJob).toHaveBeenCalledWith(
      "scheduled",
      { projectId: 1, siteId: 5 },
      { bullJobId: "job-1" },
    );
    const [script, keys, lockKey, arg] = mocks.eval.mock.calls[0]!;
    expect(script).toContain('redis.call("get", KEYS[1]) == ARGV[1]');
    expect([keys, lockKey, arg]).toEqual([1, "bing-sync-lock:5", token]);
  });

  it("does not run and does not touch a lock another job holds", async () => {
    mocks.set.mockResolvedValue(null);

    expect(await processBingJob(job)).toEqual({
      status: "skipped",
      reason: "lock_exists",
    });
    expect(mocks.runBingSyncJob).not.toHaveBeenCalled();
    expect(mocks.eval).not.toHaveBeenCalled();
  });

  it("treats a job without a trigger as a scheduled one", async () => {
    await processBingJob({ id: "j", data: { projectId: 1, siteId: 5 } });
    expect(mocks.runBingSyncJob.mock.calls[0]![0]).toBe("scheduled");
  });

  it("passes a skip of the service on and releases the lock", async () => {
    mocks.runBingSyncJob.mockResolvedValue({
      status: "skipped",
      reason: "reauth_required",
    });

    expect(await processBingJob(job)).toEqual({
      status: "skipped",
      reason: "reauth_required",
    });
    expect(mocks.eval).toHaveBeenCalledTimes(1);
  });

  it("mails the owner and stops retrying on an expired grant", async () => {
    mocks.runBingSyncJob.mockRejectedValue(
      new BingClientError("AUTH_ERROR", "GetQueryStats"),
    );

    await expect(processBingJob(job)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(mocks.notify).toHaveBeenCalledWith({
      projectId: 1,
      siteId: 5,
      trigger: "scheduled",
    });
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.eval).toHaveBeenCalledTimes(1);
  });

  it.each(["PERMISSION_ERROR", "SITE_NOT_FOUND", "BAD_REQUEST", "DEPRECATED"])(
    "stops retrying on %s",
    async (code) => {
      mocks.runBingSyncJob.mockRejectedValue(
        new BingClientError(code as never, "GetCrawlStats"),
      );

      await expect(processBingJob(job)).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(mocks.notify).not.toHaveBeenCalled();
    },
  );

  it("rethrows a rate limit as RATE_LIMIT so the queue backs off", async () => {
    const limited = new BingClientError("RATE_LIMIT", "GetPageStats");
    mocks.runBingSyncJob.mockRejectedValue(limited);

    const error = await processBingJob(job).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect((error as Error).message).toMatch(/^RATE_LIMIT: /);
    expect((error as Error).cause).toBe(limited);
  });

  it.each(["TRANSIENT", "SCHEMA"])("keeps %s retryable", async (code) => {
    const failure = new BingClientError(code as never, "GetQueryStats");
    mocks.runBingSyncJob.mockRejectedValue(failure);

    await expect(processBingJob(job)).rejects.toBe(failure);
  });

  it("publishes an error event for an unexpected failure and releases the lock", async () => {
    mocks.runBingSyncJob.mockRejectedValue(new Error("boom"));

    await expect(processBingJob(job)).rejects.toThrow("boom");
    expect(mocks.publish.mock.calls[0]![1]).toMatchObject({
      message: "Bing sync failed: boom",
    });
    expect(mocks.eval).toHaveBeenCalledTimes(1);
  });

  it("puts nothing Bing said into an event", async () => {
    mocks.runBingSyncJob.mockRejectedValue(
      new BingClientError("TRANSIENT", "GetQueryStats", { status: 502 }),
    );

    await processBingJob(job).catch(() => undefined);
    expect(JSON.stringify(mocks.publish.mock.calls)).toBe(
      JSON.stringify([
        [1, { type: "error", message: "Bing error (TRANSIENT)" }],
      ]),
    );
  });
});
