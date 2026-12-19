import { describe, expect, it } from "vitest";

import {
  addDays,
  ctrDeltaPoints,
  ctrFraction,
  ctrPercent,
  percentDelta,
  positionDelta,
  rankChange,
  summarizeWeeks,
  weekLastDay,
  weightedPosition,
  wholeWeekAnchorBounds,
  wirePosition,
} from "../aggregate";

describe("week snapping", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(weekLastDay("2026-12-05")).toBe("2026-12-11");
  });

  it("bounds the anchors of whole weeks inside a period", () => {
    expect(wholeWeekAnchorBounds("2026-12-01", "2026-12-31")).toEqual({
      from: "2026-12-01",
      to: "2026-12-25",
    });
    expect(wholeWeekAnchorBounds("2026-12-01", "2026-12-07")).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
    });
    expect(wholeWeekAnchorBounds("2026-12-01", "2026-12-06")).toBeNull();
  });

  it("keeps whole weeks and drops the ones cut by an edge, never prorating", () => {
    const summary = summarizeWeeks(
      [
        "2026-11-28", // 28.11. to 4.12.: starts before the period
        "2026-12-05",
        "2026-12-12",
        "2026-12-19",
        "2026-12-26", // 26.12. to 1.1.: ends after the period
        "2026-10-01", // far outside, ignored
      ],
      "2026-12-01",
      "2026-12-31",
    );
    expect(summary.anchors).toEqual(["2026-12-05", "2026-12-12", "2026-12-19"]);
    expect(summary.from).toBe("2026-12-05");
    expect(summary.to).toBe("2026-12-25");
    expect(summary.droppedPartial).toBe(2);
  });

  it("reports no whole week for a period shorter than one", () => {
    const summary = summarizeWeeks(["2026-12-05"], "2026-12-05", "2026-12-10");
    expect(summary).toEqual({
      anchors: [],
      from: null,
      to: null,
      droppedPartial: 1,
    });
  });

  it("counts a duplicate anchor once", () => {
    const summary = summarizeWeeks(
      ["2026-12-05", "2026-12-05"],
      "2026-12-01",
      "2026-12-31",
    );
    expect(summary.anchors).toEqual(["2026-12-05"]);
  });
});

describe("positions", () => {
  it("weights by impressions and skips empty entries", () => {
    expect(
      weightedPosition([
        { value: 2, weight: 10 },
        { value: 8, weight: 30 },
        { value: null, weight: 100 },
        { value: 0, weight: 100 },
        { value: 5, weight: 0 },
      ]),
    ).toBe(6.5);
  });

  it("is null when nothing carries a position", () => {
    expect(weightedPosition([])).toBeNull();
    expect(weightedPosition([{ value: 0, weight: 5 }])).toBeNull();
  });

  it("rounds for the wire to two decimals", () => {
    expect(wirePosition(3.14159)).toBe(3.14);
    expect(wirePosition(null)).toBeNull();
  });

  it("gives a change that is positive when the position improved", () => {
    expect(rankChange(3, 5.25)).toBe(2.3);
    expect(rankChange(6, 4)).toBe(-2);
    expect(rankChange(null, 4)).toBeNull();
  });

  it("gives a position delta that is negative when it improved", () => {
    expect(positionDelta(3, 5)).toBe(-2);
    expect(positionDelta(3, null)).toBeNull();
  });
});

describe("deltas and rates", () => {
  it("derives CTR in the units of the Google views", () => {
    expect(ctrPercent(1, 8)).toBe(12.5);
    expect(ctrFraction(1, 3)).toBe(0.3333);
    expect(ctrPercent(5, 0)).toBe(0);
  });

  it("has no percent delta without a previous value", () => {
    expect(percentDelta(10, 0)).toBeNull();
    expect(percentDelta(15, 10)).toBe(50);
  });

  it("gives CTR delta in points and null without previous impressions", () => {
    expect(
      ctrDeltaPoints(
        { clicks: 10, impressions: 100 },
        { clicks: 5, impressions: 100 },
      ),
    ).toBe(5);
    expect(
      ctrDeltaPoints(
        { clicks: 10, impressions: 100 },
        { clicks: 0, impressions: 0 },
      ),
    ).toBeNull();
  });
});
