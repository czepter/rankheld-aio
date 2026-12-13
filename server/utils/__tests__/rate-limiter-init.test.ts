import { describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({
  script: vi.fn(async () => {
    // The script load takes a moment: a second caller arrives meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return "sha";
  }),
  evalsha: vi.fn(async () => [1, 11, 0]),
}));

vi.mock("#server/infra/redis", () => ({ getRedis: () => redis }));

const { getRateLimiter } = await import("../rate-limiter");

describe("getRateLimiter", () => {
  it("gives a caller that arrives during the initialisation an initialised limiter", async () => {
    const first = getRateLimiter();
    const second = getRateLimiter();

    // The second caller uses the limiter the moment it has it.
    await expect(second.then((limiter) => limiter.checkRateLimit("x"))).resolves.toMatchObject({
      allowed: true,
    });
    expect(await first).toBe(await second);
    expect(redis.script).toHaveBeenCalledTimes(1);
  });
});
