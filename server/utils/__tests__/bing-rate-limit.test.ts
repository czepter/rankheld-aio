import { beforeEach, describe, expect, it, vi } from "vitest";

import { bingSubmitRetryAfterSeconds } from "../bing-rate-limit";

const mocks = vi.hoisted(() => ({ check: vi.fn(), getRateLimiter: vi.fn() }));
vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }),
}));

describe("bingSubmitRetryAfterSeconds", () => {
  beforeEach(() => {
    mocks.check.mockReset();
    mocks.getRateLimiter.mockReset();
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit: mocks.check });
  });

  it("counts per user and project, 30 an hour", async () => {
    mocks.check.mockResolvedValue({ allowed: true });
    await expect(bingSubmitRetryAfterSeconds("u1", "p1")).resolves.toBeNull();
    expect(mocks.check).toHaveBeenCalledWith("bing:submit:u1:p1", 1, 30, 3600);
  });

  it("returns a wait when over the limit", async () => {
    mocks.check.mockResolvedValue({ allowed: false });
    await expect(bingSubmitRetryAfterSeconds("u1", "p1")).resolves.toBe(120);
  });

  it("fails open when the limiter is down", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("redis down"));
    await expect(bingSubmitRetryAfterSeconds("u1", "p1")).resolves.toBeNull();
  });
});
