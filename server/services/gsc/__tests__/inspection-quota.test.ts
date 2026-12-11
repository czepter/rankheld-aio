import { describe, expect, it } from "vitest";

import {
  drainInspectionQuota,
  getInspectionQuota,
  takeInspectionToken,
  URL_INSPECTION_QUOTA,
} from "../inspection-quota";

/** An in-memory stand-in with the limiter's surface: continuous refill is not modelled. */
function fakeLimiter(initial: Record<string, number> = {}) {
  const tokens = new Map(Object.entries(initial));
  const taken: string[] = [];
  return {
    taken,
    tokens,
    async getStatus(key: string, rate: number) {
      return { allowed: true, remaining: tokens.get(key) ?? rate, resetAt: 0 };
    },
    async checkRateLimit(key: string, n: number, rate: number) {
      const left = tokens.get(key) ?? rate;
      if (left < n) return { allowed: false, remaining: left, resetAt: 0 };
      tokens.set(key, left - n);
      taken.push(key);
      return { allowed: true, remaining: left - n, resetAt: 0 };
    },
    async drain(key: string) {
      tokens.set(key, 0);
    },
  };
}

describe("takeInspectionToken", () => {
  it("takes one token from each bucket", async () => {
    const limiter = fakeLimiter();
    expect(await takeInspectionToken(7, "user", limiter)).toEqual({ ok: true });
    expect(limiter.tokens.get("inspect:day:7")).toBe(1999);
    expect(limiter.tokens.get("inspect:minute:7")).toBe(599);
  });

  it("refuses a user when the day bucket is empty, without taking a minute token", async () => {
    const limiter = fakeLimiter({ "inspect:day:7": 0 });
    expect(await takeInspectionToken(7, "user", limiter)).toEqual({
      ok: false,
      reason: "day",
    });
    expect(limiter.taken).toEqual([]);
  });

  it("refuses a user when the minute bucket is empty", async () => {
    const limiter = fakeLimiter({ "inspect:minute:7": 0 });
    expect(await takeInspectionToken(7, "user", limiter)).toEqual({
      ok: false,
      reason: "minute",
    });
    expect(limiter.taken).toEqual([]);
  });

  it("stops a background run at the reserve but not a user", async () => {
    const reserve = URL_INSPECTION_QUOTA.reservedForUsers;
    const atReserve = () => fakeLimiter({ "inspect:day:7": reserve });
    expect(await takeInspectionToken(7, "background", atReserve())).toEqual({
      ok: false,
      reason: "reserve",
    });
    expect(await takeInspectionToken(7, "user", atReserve())).toEqual({
      ok: true,
    });
    const above = fakeLimiter({ "inspect:day:7": reserve + 1 });
    expect(await takeInspectionToken(7, "background", above)).toEqual({
      ok: true,
    });
  });

  it("stops a background run at the minute reserve", async () => {
    const limiter = fakeLimiter({
      "inspect:minute:7": URL_INSPECTION_QUOTA.minuteReserve,
    });
    expect(await takeInspectionToken(7, "background", limiter)).toEqual({
      ok: false,
      reason: "reserve",
    });
    expect(await takeInspectionToken(7, "user", limiter)).toEqual({ ok: true });
  });

  it("keeps the buckets of two properties apart", async () => {
    const limiter = fakeLimiter({ "inspect:day:7": 0 });
    expect(await takeInspectionToken(8, "user", limiter)).toEqual({ ok: true });
  });
});

describe("drainInspectionQuota / getInspectionQuota", () => {
  it("empties the named bucket only", async () => {
    const limiter = fakeLimiter();
    await drainInspectionQuota(7, "day", limiter);
    expect(await getInspectionQuota(7, limiter)).toEqual({
      dayRemaining: 0,
      dayLimit: 2000,
      minuteRemaining: 600,
      minuteLimit: 600,
      reservedForUsers: 500,
    });
  });
});
