import { describe, expect, it } from "vitest";

import {
  QUIET_WEEK_THRESHOLD,
  isoWeekNumber,
  lastCompleteWeek,
  pickTopRankings,
  previousWindow,
  summarizeWeek,
  type KeywordWeek,
} from "#server/services/notifications/summary-rules";

const kw = (over: Partial<KeywordWeek>): KeywordWeek => {
  const position = over.position ?? null;
  const previousPosition = over.previousPosition ?? null;
  return {
    keyword: "kw",
    position,
    previousPosition,
    change:
      position !== null && previousPosition !== null
        ? previousPosition - position
        : null,
    searchVolume: null,
    measuredCurrent: true,
    measuredPrevious: true,
    ...over,
  };
};

/** A unit with no measurement in the reported week (weekly or monthly cadence). */
const unmeasuredThisWeek = (over: Partial<KeywordWeek>) =>
  kw({ ...over, position: null, measuredCurrent: false });

describe("lastCompleteWeek", () => {
  it("reports the Monday-to-Sunday week that just ended when run on a Monday", () => {
    // 2026-09-07 is a Monday.
    expect(lastCompleteWeek("2026-09-07")).toEqual({
      startDate: "2026-08-31",
      endDate: "2026-09-06",
    });
  });

  it("reports the same week when the worker comes up late on Tuesday", () => {
    expect(lastCompleteWeek("2026-09-08")).toEqual(
      lastCompleteWeek("2026-09-07"),
    );
  });

  it("does not roll into the current week when run on a Sunday", () => {
    // 2026-09-13 is a Sunday; the week containing it is not complete yet.
    expect(lastCompleteWeek("2026-09-13")).toEqual({
      startDate: "2026-08-31",
      endDate: "2026-09-06",
    });
  });

  it("hands the comparison window the seven days before", () => {
    expect(previousWindow(lastCompleteWeek("2026-09-07"))).toEqual({
      startDate: "2026-08-24",
      endDate: "2026-08-30",
    });
  });
});

describe("isoWeekNumber", () => {
  it.each([
    ["2026-08-31", 36],
    ["2026-01-01", 1],
    ["2027-01-04", 1],
  ])("%s is week %i", (iso, week) => {
    expect(isoWeekNumber(iso)).toBe(week);
  });
});

describe("pickTopRankings", () => {
  it("orders by best current position and puts unranked keywords last", () => {
    const rows = [
      kw({ keyword: "c", position: 6 }),
      kw({ keyword: "unranked", position: null }),
      kw({ keyword: "a", position: 1 }),
      kw({ keyword: "b", position: 3 }),
    ];
    expect(pickTopRankings(rows).map((r) => r.keyword)).toEqual([
      "a",
      "b",
      "c",
      "unranked",
    ]);
  });
});

describe("summarizeWeek", () => {
  it("splits winners and losers by week-over-week change, biggest first", () => {
    const summary = summarizeWeek([
      kw({ keyword: "big win", position: 6, previousPosition: 18 }),
      kw({ keyword: "small win", position: 10, previousPosition: 12 }),
      kw({ keyword: "big loss", position: 17, previousPosition: 4 }),
      kw({ keyword: "flat", position: 5, previousPosition: 5 }),
    ]);

    expect(summary.winners.map((r) => r.keyword)).toEqual([
      "big win",
      "small win",
    ]);
    expect(summary.losers.map((r) => r.keyword)).toEqual(["big loss"]);
    // "flat" is in neither list — a change of 0 is not a move.
    expect(summary.winners.concat(summary.losers)).toHaveLength(3);
  });

  it("counts threshold crossings in both directions", () => {
    const summary = summarizeWeek([
      kw({ position: 8, previousPosition: 14 }), // entered top 10
      kw({ position: 2, previousPosition: 9 }), // entered top 10? no — was already in; entered top 3
      kw({ position: 14, previousPosition: 8 }), // left top 10
      kw({ position: null, previousPosition: 6 }), // fell out entirely
    ]);

    expect(summary.enteredTop10).toBe(1);
    expect(summary.enteredTop3).toBe(1);
    // Both the drop to 14 and the disappearance count as leaving the top 10.
    expect(summary.leftTop10).toBe(2);
    expect(summary.top10Delta).toBe(2 - 3);
  });

  it("calls a week quiet when nothing moved far and nothing crossed the top 10", () => {
    const summary = summarizeWeek([
      kw({ position: 4, previousPosition: 4 }),
      // moves the full threshold, but stays inside the top 10 throughout
      kw({ position: 9, previousPosition: 9 - QUIET_WEEK_THRESHOLD }),
    ]);
    expect(summary.quiet).toBe(true);
  });

  it("is not quiet when a keyword crossed the top 10 without moving far", () => {
    const summary = summarizeWeek([kw({ position: 10, previousPosition: 11 })]);
    expect(summary.quiet).toBe(false);
  });

  it("is not quiet when a keyword moved past the threshold", () => {
    const summary = summarizeWeek([
      kw({ position: 20, previousPosition: 20 + QUIET_WEEK_THRESHOLD + 1 }),
    ]);
    expect(summary.quiet).toBe(false);
  });
});

describe("summarizeWeek with weeks without a measurement", () => {
  // A measurement is the stored result of a unit for one day. A unit measured
  // every eight days has weeks without one; that is "unknown", not "unranked".

  it("does not count a week without a measurement as leaving the top 10 or as a loss", () => {
    const summary = summarizeWeek([
      unmeasuredThisWeek({ keyword: "weekly", previousPosition: 4 }),
    ]);

    expect(summary.leftTop10).toBe(0);
    expect(summary.losers).toEqual([]);
    expect(summary.top10Delta).toBe(0);
    expect(summary.quiet).toBe(true);
  });

  it("keeps last week's standing in the top 10 count and the top rankings", () => {
    const summary = summarizeWeek([
      unmeasuredThisWeek({ keyword: "weekly", previousPosition: 4 }),
      kw({ keyword: "daily", position: 7, previousPosition: 7 }),
    ]);

    expect(summary.top10).toBe(2);
    expect(summary.topRankings).toEqual([
      expect.objectContaining({ keyword: "weekly", position: 4, change: null }),
      expect.objectContaining({ keyword: "daily", position: 7 }),
    ]);
  });

  it("does not count a first measurement after an unmeasured week as entering the top 10 or as a win", () => {
    const summary = summarizeWeek([
      kw({
        keyword: "weekly",
        position: 3,
        previousPosition: null,
        measuredPrevious: false,
      }),
    ]);

    expect(summary.enteredTop10).toBe(0);
    expect(summary.enteredTop3).toBe(0);
    expect(summary.winners).toEqual([]);
    expect(summary.top10).toBe(1);
    expect(summary.top10Delta).toBe(0);
  });

  it("still counts a measured week without our domain as unranked", () => {
    const summary = summarizeWeek([
      kw({ keyword: "gone", position: null, previousPosition: 6 }),
    ]);
    expect(summary.leftTop10).toBe(1);
    expect(summary.top10).toBe(0);
  });
});
