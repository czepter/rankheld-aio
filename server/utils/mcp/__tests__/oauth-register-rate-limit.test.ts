import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  OAUTH_REGISTER_RATE_LIMITS,
  __resetOAuthRegisterFallbackForTests,
  oauthRegisterRetryAfterSeconds,
} from "../oauth-register-rate-limit";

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

describe("oauthRegisterRetryAfterSeconds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetOAuthRegisterFallbackForTests();
  });

  it("returns null when both ip and global buckets allow the request", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await expect(oauthRegisterRetryAfterSeconds("203.0.113.1")).resolves.toBe(
      null,
    );
    expect(checkRateLimit).toHaveBeenCalledTimes(2);
    expect(checkRateLimit).toHaveBeenNthCalledWith(
      1,
      "oauth:register:ip:203.0.113.1",
      1,
      OAUTH_REGISTER_RATE_LIMITS.ip,
      600,
    );
    expect(checkRateLimit).toHaveBeenNthCalledWith(
      2,
      "oauth:register:global:all",
      1,
      OAUTH_REGISTER_RATE_LIMITS.global,
      600,
    );
  });

  it("returns Retry-After seconds when the per-IP bucket is exhausted", async () => {
    const checkRateLimit = vi.fn().mockResolvedValueOnce({ allowed: false });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    const retryAfter = await oauthRegisterRetryAfterSeconds("203.0.113.1");
    expect(retryAfter).toBeGreaterThan(0);
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
  });

  it("enforces an in-process fallback limit when Redis is unavailable", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis unavailable"));
    const now = 1_700_000_000_000;

    for (let i = 0; i < OAUTH_REGISTER_RATE_LIMITS.ip; i++) {
      await expect(
        oauthRegisterRetryAfterSeconds("198.51.100.7", now),
      ).resolves.toBeNull();
    }

    const blocked = await oauthRegisterRetryAfterSeconds("198.51.100.7", now);
    expect(blocked).toBeGreaterThan(0);
  });

  it("does not produce an unhandledRejection when Redis rejects after timing out", async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      let rejectLater!: (err: Error) => void;
      const hanging = new Promise<never>((_resolve, reject) => {
        rejectLater = reject;
      });
      mocks.getRateLimiter.mockReturnValue(hanging);

      const pending = oauthRegisterRetryAfterSeconds("198.51.100.9");
      await vi.advanceTimersByTimeAsync(600);
      await expect(pending).resolves.toBeNull();

      rejectLater(new Error("late redis failure after timeout"));
      await vi.advanceTimersByTimeAsync(10);

      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      vi.useRealTimers();
    }
  });

  it("never evicts the global fallback counter when >2048 distinct IPs arrive", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis unavailable"));
    const now = 1_700_000_000_000;

    // Exhaust the global limit across 60 distinct IPs
    for (let i = 0; i < OAUTH_REGISTER_RATE_LIMITS.global; i++) {
      await expect(
        oauthRegisterRetryAfterSeconds(
          `198.51.${Math.floor(i / 250)}.${(i % 250) + 1}`,
          now,
        ),
      ).resolves.toBeNull();
    }

    // Flood 2100 more distinct IPs: every single one must remain blocked and
    // must never evict the global counter.
    for (let i = 0; i < 2100; i++) {
      const a = 10 + Math.floor(i / 250);
      const b = (i % 250) + 1;
      const retry = await oauthRegisterRetryAfterSeconds(
        `203.0.${a}.${b}`,
        now,
      );
      expect(retry, `request ${i}`).toBeGreaterThan(0);
    }
  });

  it("groups IPv6 addresses by /64 subnet in both Redis and fallback rate-limit keys", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await oauthRegisterRetryAfterSeconds("2001:0db8:0000:0001::1");
    await oauthRegisterRetryAfterSeconds("2001:db8:0:1:dead:beef::99");

    expect(checkRateLimit).toHaveBeenNthCalledWith(
      1,
      "oauth:register:ip:2001:db8:0:1::/64",
      1,
      OAUTH_REGISTER_RATE_LIMITS.ip,
      600,
    );
    expect(checkRateLimit).toHaveBeenNthCalledWith(
      3,
      "oauth:register:ip:2001:db8:0:1::/64",
      1,
      OAUTH_REGISTER_RATE_LIMITS.ip,
      600,
    );
  });
});
