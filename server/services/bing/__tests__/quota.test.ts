import { describe, expect, it } from "vitest";

import {
  interpretDailyQuota,
  interpretMonthlyQuota,
  nextUtcMidnight,
  utcDayStart,
} from "../quota-math";

describe("interpretDailyQuota", () => {
  it("has no number to offer when Bing gave none", () => {
    expect(
      interpretDailyQuota({ dailyQuota: null, submittedToday: 3 }),
    ).toEqual({ remaining: null, limit: null, reading: "unknown" });
  });

  it("takes the number as it is while nothing was sent today", () => {
    expect(interpretDailyQuota({ dailyQuota: 100, submittedToday: 0 })).toEqual(
      {
        remaining: 100,
        limit: null,
        reading: "remaining",
      },
    );
  });

  it("reads a number that dropped after our batch as what is left", () => {
    expect(
      interpretDailyQuota({
        dailyQuota: 90,
        submittedToday: 10,
        hint: { before: 100, after: 90, sent: 10 },
      }),
    ).toEqual({ remaining: 90, limit: null, reading: "remaining" });
  });

  it("reads a number that stayed after our batch as the limit and subtracts the log", () => {
    expect(
      interpretDailyQuota({
        dailyQuota: 100,
        submittedToday: 30,
        hint: { before: 100, after: 100, sent: 30 },
      }),
    ).toEqual({ remaining: 70, limit: 100, reading: "limit" });
  });

  it("assumes the limit when sent today but nothing tells the readings apart", () => {
    expect(
      interpretDailyQuota({
        dailyQuota: 10,
        submittedToday: 4,
        hint: null,
      }),
    ).toEqual({ remaining: 6, limit: 10, reading: "limit" });
  });

  it("ignores a hint whose after-number is missing", () => {
    expect(
      interpretDailyQuota({
        dailyQuota: 10,
        submittedToday: 4,
        hint: { before: 10, after: null, sent: 4 },
      }).reading,
    ).toBe("limit");
  });

  it("never goes below zero", () => {
    expect(
      interpretDailyQuota({
        dailyQuota: 5,
        submittedToday: 20,
        hint: { before: 5, after: 5, sent: 20 },
      }).remaining,
    ).toBe(0);
    expect(
      interpretDailyQuota({ dailyQuota: -3, submittedToday: 0 }).remaining,
    ).toBe(0);
  });
});

describe("interpretMonthlyQuota", () => {
  it("clamps and keeps null", () => {
    expect(interpretMonthlyQuota(null)).toBeNull();
    expect(interpretMonthlyQuota(-5)).toBe(0);
    expect(interpretMonthlyQuota(300)).toBe(300);
  });
});

describe("UTC day helpers", () => {
  it("snaps to the UTC day and finds the next midnight", () => {
    const now = new Date("2026-12-19T23:59:59.000Z");
    expect(utcDayStart(now).toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(nextUtcMidnight(now).toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });
});
