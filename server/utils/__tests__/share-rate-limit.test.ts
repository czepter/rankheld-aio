import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { shareRetryAfterSeconds } from "../share-rate-limit";

const mocks = vi.hoisted(() => ({
  getRateLimiter: vi.fn(),
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("shareRetryAfterSeconds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not leak an unhandledRejection when Redis rejects after the timeout", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      let rejectLater!: (err: Error) => void;
      const hanging = new Promise<never>((_resolve, reject) => {
        rejectLater = reject;
      });
      mocks.getRateLimiter.mockReturnValue(hanging);

      const pending = shareRetryAfterSeconds("ip", "2001:db8:0:1::42");
      await vi.advanceTimersByTimeAsync(600);
      await expect(pending).resolves.toBeNull();

      // Now reject the losing promise after the race already timed out.
      rejectLater(new Error("late redis disconnect"));
      await vi.advanceTimersByTimeAsync(10);

      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("aggregates IPv6 addresses to /64 for the per-IP share bucket", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await shareRetryAfterSeconds("ip", "2001:0db8:0000:0001::1");
    await shareRetryAfterSeconds("ip", "2001:db8:0:1:ffff:aaaa:bbbb:cccc");

    expect(checkRateLimit).toHaveBeenNthCalledWith(
      1,
      "share:ip:2001:db8:0:1::/64",
      1,
      60,
      60,
    );
    expect(checkRateLimit).toHaveBeenNthCalledWith(
      2,
      "share:ip:2001:db8:0:1::/64",
      1,
      60,
      60,
    );
  });
});
