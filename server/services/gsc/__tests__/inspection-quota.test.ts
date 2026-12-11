import { describe, expect, it } from "vitest";

import {
  dayKey,
  drainInspectionQuota,
  getInspectionQuota,
  minuteKey,
  takeInspectionToken,
  URL_INSPECTION_QUOTA,
} from "../inspection-quota";

/** An in-memory stand-in with the limiter's surface: continuous refill is not modelled. */
const A = "https://example.com/";
const B = "sc-domain:example.org";

function fakeLimiter(
  initial: Record<string, number> = {},
  options: { statusIgnoresTokens?: boolean } = {},
) {
  const tokens = new Map(Object.entries(initial));
  const taken: string[] = [];
  return {
    taken,
    tokens,
    async getStatus(key: string, rate: number) {
      const remaining = options.statusIgnoresTokens
        ? rate
        : (tokens.get(key) ?? rate);
      return { allowed: true, remaining, resetAt: 0 };
    },
    async refund(key: string, n: number, rate: number) {
      tokens.set(key, Math.min(rate, (tokens.get(key) ?? rate) + n));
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
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({ ok: true });
    expect(limiter.tokens.get(dayKey(A))).toBe(1999);
    expect(limiter.tokens.get(minuteKey(A))).toBe(599);
  });

  it("refuses a user when the day bucket is empty, without taking a minute token", async () => {
    const limiter = fakeLimiter({ [dayKey(A)]: 0 });
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({
      ok: false,
      reason: "day",
    });
    expect(limiter.taken).toEqual([]);
  });

  it("refuses a user when the minute bucket is empty", async () => {
    const limiter = fakeLimiter({ [minuteKey(A)]: 0 });
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({
      ok: false,
      reason: "minute",
    });
    expect(limiter.taken).toEqual([]);
  });

  it("stops a background run at the reserve but not a user", async () => {
    const reserve = URL_INSPECTION_QUOTA.reservedForUsers;
    const atReserve = () => fakeLimiter({ [dayKey(A)]: reserve });
    expect(await takeInspectionToken(A, "background", atReserve())).toEqual({
      ok: false,
      reason: "reserve",
    });
    expect(await takeInspectionToken(A, "user", atReserve())).toEqual({
      ok: true,
    });
    const above = fakeLimiter({ [dayKey(A)]: reserve + 1 });
    expect(await takeInspectionToken(A, "background", above)).toEqual({
      ok: true,
    });
  });

  it("stops a background run at the minute reserve", async () => {
    const limiter = fakeLimiter({
      [minuteKey(A)]: URL_INSPECTION_QUOTA.minuteReserve,
    });
    expect(await takeInspectionToken(A, "background", limiter)).toEqual({
      ok: false,
      reason: "reserve",
    });
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({ ok: true });
  });

  it("does not spend the day token when the minute bucket refuses", async () => {
    // The status read says "fine" (a race); the take on the minute bucket refuses.
    const limiter = fakeLimiter(
      { [minuteKey(A)]: 0 },
      { statusIgnoresTokens: true },
    );
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({
      ok: false,
      reason: "minute",
    });
    expect(limiter.tokens.get(dayKey(A))).toBeUndefined();
  });

  it("hands the minute token back when the day bucket refuses", async () => {
    const limiter = fakeLimiter(
      { [dayKey(A)]: 0 },
      { statusIgnoresTokens: true },
    );
    expect(await takeInspectionToken(A, "user", limiter)).toEqual({
      ok: false,
      reason: "day",
    });
    expect(limiter.tokens.get(minuteKey(A))).toBe(600);
  });

  it("names the buckets after the property address, whatever its spelling of case", () => {
    expect(dayKey("https://Example.com/ ")).toBe(
      dayKey("https://example.com/"),
    );
    expect(dayKey(A)).not.toBe(dayKey(B));
    expect(dayKey(A)).not.toBe(minuteKey(A));
  });

  it("keeps the buckets of two properties apart", async () => {
    const limiter = fakeLimiter({ [dayKey(A)]: 0 });
    expect(await takeInspectionToken(B, "user", limiter)).toEqual({ ok: true });
  });
});

describe("drainInspectionQuota / getInspectionQuota", () => {
  it("empties the named bucket only", async () => {
    const limiter = fakeLimiter();
    await drainInspectionQuota(A, "day", limiter);
    expect(await getInspectionQuota(A, limiter)).toEqual({
      dayRemaining: 0,
      dayLimit: 2000,
      minuteRemaining: 600,
      minuteLimit: 600,
      reservedForUsers: 500,
    });
  });
});
