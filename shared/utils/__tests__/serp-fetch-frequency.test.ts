import { describe, expect, it } from "vitest";
import {
  isSerpFetchFrequency,
  isSerpKeywordDue,
  maxSerpFetchFrequency,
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
