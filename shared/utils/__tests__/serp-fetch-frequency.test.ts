import { describe, expect, it } from "vitest";
import {
  isSerpFetchFrequency,
  isSerpKeywordDue,
  maxSerpFetchFrequency,
  remainingScheduledRuns,
  SERP_FETCH_FREQUENCIES,
  serpFetchFrequencyOn,
} from "../serp-fetch-frequency";

describe("SERP_FETCH_FREQUENCIES", () => {
  it("lists the three tiers in low-to-high order", () => {
    expect(SERP_FETCH_FREQUENCIES).toEqual(["low", "medium", "high"]);
  });
});

describe("isSerpFetchFrequency", () => {
  it("accepts the three valid tiers", () => {
    expect(isSerpFetchFrequency("low")).toBe(true);
    expect(isSerpFetchFrequency("medium")).toBe(true);
    expect(isSerpFetchFrequency("high")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isSerpFetchFrequency("weekly")).toBe(false);
    expect(isSerpFetchFrequency(undefined)).toBe(false);
    expect(isSerpFetchFrequency(null)).toBe(false);
    expect(isSerpFetchFrequency(3)).toBe(false);
  });
});

describe("maxSerpFetchFrequency", () => {
  it("returns the fastest tier among multiple projects", () => {
    expect(maxSerpFetchFrequency(["medium", "high"])).toBe("high");
    expect(maxSerpFetchFrequency(["low", "medium"])).toBe("medium");
    expect(maxSerpFetchFrequency(["low"])).toBe("low");
  });

  it("falls back to medium when nothing is active (defensive default)", () => {
    expect(maxSerpFetchFrequency([])).toBe("medium");
  });

  it("re-derives correctly after a project downgrades (inherits the remaining max)", () => {
    // project 1 = medium, project 2 was high then drops to low -> resolved = medium
    expect(maxSerpFetchFrequency(["medium", "low"])).toBe("medium");
  });
});

describe("isSerpKeywordDue", () => {
  const now = new Date("2026-07-21T04:00:00Z");

  it("high is always due", () => {
    expect(
      isSerpKeywordDue({ fetchFrequency: "high", lastEnqueuedAt: now, now }),
    ).toBe(true);
  });

  it("medium/low are due when never enqueued", () => {
    expect(
      isSerpKeywordDue({ fetchFrequency: "medium", lastEnqueuedAt: null, now }),
    ).toBe(true);
    expect(
      isSerpKeywordDue({ fetchFrequency: "low", lastEnqueuedAt: null, now }),
    ).toBe(true);
  });

  it("medium is due at exactly 7 days, not before", () => {
    const sixDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    expect(
      isSerpKeywordDue({
        fetchFrequency: "medium",
        lastEnqueuedAt: sixDaysAgo,
        now,
      }),
    ).toBe(false);
    expect(
      isSerpKeywordDue({
        fetchFrequency: "medium",
        lastEnqueuedAt: sevenDaysAgo,
        now,
      }),
    ).toBe(true);
  });

  it("low is due at exactly 30 days, not before", () => {
    const twentyNineDaysAgo = new Date(
      now.getTime() - 29 * 24 * 60 * 60 * 1000,
    );
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(
      isSerpKeywordDue({
        fetchFrequency: "low",
        lastEnqueuedAt: twentyNineDaysAgo,
        now,
      }),
    ).toBe(false);
    expect(
      isSerpKeywordDue({
        fetchFrequency: "low",
        lastEnqueuedAt: thirtyDaysAgo,
        now,
      }),
    ).toBe(true);
  });
});

describe("remainingScheduledRuns", () => {
  const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
  const runs = (
    fetchFrequency: "low" | "medium" | "high",
    now: string,
    last: string | null = null,
  ) =>
    remainingScheduledRuns({
      fetchFrequency,
      now: at(now),
      lastEnqueuedAt: last === null ? null : at(last),
    });

  it("counts every day of a daily unit, today unless it was posted", () => {
    expect(runs("high", "2026-07-01")).toBe(31);
    expect(runs("high", "2026-07-16")).toBe(16);
    expect(runs("high", "2026-07-31")).toBe(1);
    expect(runs("high", "2026-07-01", "2026-07-01")).toBe(30);
    expect(runs("high", "2026-07-31", "2026-07-31")).toBe(0);
    expect(runs("high", "2026-07-16", "2026-07-15")).toBe(16);
  });

  it("counts a never posted unit as due today", () => {
    expect(runs("medium", "2026-07-01")).toBe(5);
    expect(runs("medium", "2026-07-31")).toBe(1);
    expect(runs("low", "2026-07-01")).toBe(2);
    expect(runs("low", "2026-07-16")).toBe(1);
  });

  it("starts a weekly or monthly unit a window after its last post", () => {
    // Posted today: 8, 15, 22 and 29 July.
    expect(runs("medium", "2026-07-01", "2026-07-01")).toBe(4);
    // Due on 20 July, then 27 July.
    expect(runs("medium", "2026-07-16", "2026-07-13")).toBe(2);
    // Overdue: today, then every week.
    expect(runs("medium", "2026-07-16", "2026-07-01")).toBe(3);
    expect(runs("medium", "2026-07-31", "2026-07-30")).toBe(0);
    expect(runs("low", "2026-07-02", "2026-07-01")).toBe(1);
    expect(runs("low", "2026-07-02", "2026-07-02")).toBe(0);
  });

  it("starts over in a new month and follows the month's length", () => {
    expect(runs("high", "2026-08-01", "2026-07-31")).toBe(31);
    expect(runs("medium", "2026-08-01", "2026-07-31")).toBe(4);
    expect(runs("high", "2027-02-01")).toBe(28);
    expect(runs("low", "2027-01-01", "2026-12-31")).toBe(1);
  });
});

describe("serpFetchFrequencyOn", () => {
  const change = (previousFrequency: string, changedAt: string) => ({
    previousFrequency,
    changedAt: new Date(changedAt),
  });
  const changes = [
    change("low", "2026-10-10T12:00:00Z"),
    change("medium", "2026-10-22T18:45:00Z"),
  ];

  it("is the current cadence without a later switch", () => {
    expect(serpFetchFrequencyOn("2026-10-23", "high", changes)).toBe("high");
    expect(serpFetchFrequencyOn("2026-10-01", "high", [])).toBe("high");
  });

  it("gives the day of a switch to the old cadence", () => {
    expect(serpFetchFrequencyOn("2026-10-22", "high", changes)).toBe("medium");
    expect(serpFetchFrequencyOn("2026-10-11", "high", changes)).toBe("medium");
    expect(serpFetchFrequencyOn("2026-10-10", "high", changes)).toBe("low");
  });

  it("counts a switch at midnight for the day it opens", () => {
    const atMidnight = [change("medium", "2026-10-22T00:00:00Z")];
    expect(serpFetchFrequencyOn("2026-10-22", "high", atMidnight)).toBe(
      "medium",
    );
    expect(serpFetchFrequencyOn("2026-10-23", "high", atMidnight)).toBe("high");
  });
});
