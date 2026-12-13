import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  INDEXNOW_LIMITS,
  indexNowRetryAfterSeconds,
} from "../indexnow-rate-limit";

const checkRateLimit = vi.hoisted(() => vi.fn());
vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: async () => ({ checkRateLimit }),
}));

describe("indexNowRetryAfterSeconds", () => {
  beforeEach(() => {
    checkRateLimit.mockReset();
  });

  it("counts per kind, user and project over an hour", async () => {
    checkRateLimit.mockResolvedValue({ allowed: true });

    expect(await indexNowRetryAfterSeconds("submit", "u1", "p1")).toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(
      "indexnow:submit:u1:p1",
      1,
      INDEXNOW_LIMITS.submit.perHour,
      3600,
    );
  });

  it("names how long to wait when over the limit", async () => {
    checkRateLimit.mockResolvedValue({ allowed: false });

    expect(await indexNowRetryAfterSeconds("verify", "u1", "p1")).toBe(
      Math.ceil(3600 / INDEXNOW_LIMITS.verify.perHour),
    );
  });

  it("lets the request through when the counter is unavailable", async () => {
    checkRateLimit.mockRejectedValue(new Error("redis down"));

    expect(await indexNowRetryAfterSeconds("submit", "u1", "p1")).toBeNull();
  });
});
