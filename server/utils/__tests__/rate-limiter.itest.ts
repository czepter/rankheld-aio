import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { RateLimiter } from "../rate-limiter";
import { Redis } from "ioredis";

describe("RateLimiter", () => {
  let redis: Redis;
  let rateLimiter: RateLimiter;

  beforeEach(async () => {
    const url = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
    // A db in the URL would beat an options object. The flushdb calls below
    // must never leave database 15.
    url.pathname = "/15";
    redis = new Redis(url.toString());

    // Flush the test database
    await redis.flushdb();

    rateLimiter = new RateLimiter(redis);
    await rateLimiter.initialize();
  });

  afterEach(async () => {
    await redis.flushdb();
    await redis.quit();
  });

  it("should allow requests within rate limit", async () => {
    const result = await rateLimiter.checkRateLimit("user1", 1, 10, 60);
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(9);
    expect(result.resetAt).toBeGreaterThan(0);
  });

  it("should reject requests exceeding rate limit", async () => {
    const rate = 3;
    const window = 60;

    // First 3 requests should pass
    for (let i = 0; i < 3; i++) {
      const result = await rateLimiter.checkRateLimit("user2", 1, rate, window);
      expect(result.allowed).toBe(true);
    }

    // 4th request should fail
    const result = await rateLimiter.checkRateLimit("user2", 1, rate, window);
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
  });

  it("should consume multiple tokens in single request", async () => {
    const result = await rateLimiter.checkRateLimit("user3", 5, 10, 60);
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(5);

    // Next request asking for 6 tokens should fail
    const result2 = await rateLimiter.checkRateLimit("user3", 6, 10, 60);
    expect(result2.allowed).toBe(false);
  });

  // This used to sleep for a real 1500ms and then assert an exact token-bucket
  // refill, which made the suite 1.5s slower and made the assertion a race:
  // the elapsed time it actually measured was wall-clock, so under load the
  // refill could overshoot or the surrounding await could drift.
  //
  // The Lua script always took `now` as an argument and derived the refill
  // from it; only the caller could not supply one. It can now, so the clock is
  // an input rather than something to wait for — the same fix, and the same
  // reasoning, as the `now` clock threaded through
  // server/services/serp/detail.ts.
  it("refills tokens as the clock advances", async () => {
    const window = 2; // 2-second window
    const rate = 10;
    const t0 = 1_800_000_000; // fixed, arbitrary unix second

    // Consume the whole bucket at t0.
    for (let i = 0; i < 10; i++) {
      await rateLimiter.checkRateLimit("user4", 1, rate, window, t0);
    }

    // Still at t0: empty, so refused.
    let result = await rateLimiter.checkRateLimit("user4", 1, rate, window, t0);
    expect(result.allowed).toBe(false);

    // One second into a two-second window is half a bucket back.
    result = await rateLimiter.checkRateLimit("user4", 1, rate, window, t0 + 1);
    expect(result.allowed).toBe(true);

    // And the boundary is real: asking for more than the half that refilled
    // is still refused. Without this, a script that refilled the bucket
    // completely on any elapsed time at all would pass the assertion above.
    const fresh = "user4-boundary";
    for (let i = 0; i < 10; i++) {
      await rateLimiter.checkRateLimit(fresh, 1, rate, window, t0);
    }
    const overdraft = await rateLimiter.checkRateLimit(
      fresh,
      6,
      rate,
      window,
      t0 + 1,
    );
    expect(overdraft.allowed).toBe(false);
  });

  it("should return current status without modifying state", async () => {
    // Check initial status
    let status = await rateLimiter.getStatus("user5", 10, 60);
    expect(status.remaining).toBe(10);

    // Consume some tokens
    await rateLimiter.checkRateLimit("user5", 3, 10, 60);

    // Status should reflect consumed tokens
    status = await rateLimiter.getStatus("user5", 10, 60);
    expect(status.remaining).toBe(7);
  });

  it("should reset rate limit for a user", async () => {
    // Consume all tokens
    const rate = 5;
    for (let i = 0; i < 5; i++) {
      await rateLimiter.checkRateLimit("user6", 1, rate, 60);
    }

    // Should be rate limited
    let result = await rateLimiter.checkRateLimit("user6", 1, rate, 60);
    expect(result.allowed).toBe(false);

    // Reset
    await rateLimiter.reset("user6");

    // Should be allowed again
    result = await rateLimiter.checkRateLimit("user6", 1, rate, 60);
    expect(result.allowed).toBe(true);
  });

  it("should handle independent users separately", async () => {
    const rate = 2;

    // User A uses all tokens
    for (let i = 0; i < 2; i++) {
      await rateLimiter.checkRateLimit("userA", 1, rate, 60);
    }

    // User B should be unaffected
    const result = await rateLimiter.checkRateLimit("userB", 1, rate, 60);
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(1);

    // User A should still be rate limited
    const resultA = await rateLimiter.checkRateLimit("userA", 1, rate, 60);
    expect(resultA.allowed).toBe(false);
  });

  it("should persist state across multiple checks", async () => {
    const rate = 5;

    // First check
    const result1 = await rateLimiter.checkRateLimit("user7", 2, rate, 60);
    expect(result1.remaining).toBe(3);

    // Second check
    const result2 = await rateLimiter.checkRateLimit("user7", 1, rate, 60);
    expect(result2.remaining).toBe(2);

    // Third check
    const result3 = await rateLimiter.checkRateLimit("user7", 1, rate, 60);
    expect(result3.remaining).toBe(1);

    // Fourth check should still fit exactly into the remaining token.
    const result4 = await rateLimiter.checkRateLimit("user7", 1, rate, 60);
    expect(result4.allowed).toBe(true);
    expect(result4.remaining).toBe(0);

    // Fifth check should fail.
    const result5 = await rateLimiter.checkRateLimit("user7", 1, rate, 60);
    expect(result5.allowed).toBe(false);
  });

  it("should drain a bucket and refill it later", async () => {
    const start = 1_800_000_000;
    await rateLimiter.checkRateLimit("user8", 1, 10, 100, start);
    await rateLimiter.drain("user8", 100, start);

    const empty = await rateLimiter.getStatus("user8", 10, 100);
    expect(empty.remaining).toBeLessThan(10);
    const denied = await rateLimiter.checkRateLimit("user8", 1, 10, 100, start);
    expect(denied.allowed).toBe(false);

    // A tenth of the window brings one token back.
    const later = await rateLimiter.checkRateLimit(
      "user8",
      1,
      10,
      100,
      start + 10,
    );
    expect(later.allowed).toBe(true);
  });

  it("should hand tokens back with a refund, up to the rate", async () => {
    const start = 1_800_000_000;
    await rateLimiter.checkRateLimit("user9", 3, 10, 100, start);
    await rateLimiter.refund("user9", 2, 10, 100);
    expect((await rateLimiter.getStatus("user9", 10, 100)).remaining).toBe(9);

    await rateLimiter.refund("user9", 50, 10, 100);
    expect((await rateLimiter.getStatus("user9", 10, 100)).remaining).toBe(10);
  });

  it("should ignore a refund for a bucket that does not exist", async () => {
    await rateLimiter.refund("user-never-used", 1, 10, 100);
    expect(
      (await rateLimiter.getStatus("user-never-used", 10, 100)).remaining,
    ).toBe(10);
  });

  it("stops a fixed window at the limit, however many calls arrive at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        rateLimiter.consumeFixedWindow("fixed-parallel", 10, 900),
      ),
    );

    expect(results.filter((r) => r.allowed)).toHaveLength(10);
  });

  it("does not extend a fixed window while it is blocked", async () => {
    for (let i = 0; i < 2; i++) {
      await rateLimiter.consumeFixedWindow("fixed-ttl", 2, 900);
    }
    await redis.expire("gsc:rate-limit:fixed-ttl", 100);

    const blocked = await rateLimiter.consumeFixedWindow("fixed-ttl", 2, 900);

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeLessThanOrEqual(100);
    expect(await redis.ttl("gsc:rate-limit:fixed-ttl")).toBeLessThanOrEqual(
      100,
    );
  });

  it("releases one fixed-window slot and drops the key at zero", async () => {
    await rateLimiter.consumeFixedWindow("fixed-release", 2, 900);
    await rateLimiter.consumeFixedWindow("fixed-release", 2, 900);

    await rateLimiter.releaseFixedWindow("fixed-release");
    expect(await redis.get("gsc:rate-limit:fixed-release")).toBe("1");

    await rateLimiter.releaseFixedWindow("fixed-release");
    expect(await redis.exists("gsc:rate-limit:fixed-release")).toBe(0);
  });
});
