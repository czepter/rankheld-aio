import { describe, expect, it } from "vitest";

import { effectWindows, verdictFor } from "../effect";

const side = (clicks: number, position: number | null = null) => ({
  clicks,
  impressions: 1000,
  position,
});

describe("effectWindows", () => {
  it("measures 28 days before and after the cutoff", () => {
    expect(effectWindows("2026-11-01", "2026-12-10")).toEqual({
      beforeStart: "2026-10-04",
      beforeEnd: "2026-10-31",
      afterStart: "2026-11-01",
      afterEnd: "2026-11-28",
      daysMeasured: 28,
    });
  });

  it("ends the after window at the newest day with data", () => {
    const windows = effectWindows("2026-12-01", "2026-12-10");
    expect(windows.afterEnd).toBe("2026-12-10");
    expect(windows.daysMeasured).toBe(10);
  });

  it("has no days before the cutoff is reached", () => {
    expect(effectWindows("2026-12-12", "2026-12-10").daysMeasured).toBe(0);
  });
});

describe("verdictFor", () => {
  const verdict = (
    before: ReturnType<typeof side>,
    after: ReturnType<typeof side>,
    daysMeasured = 28,
  ) => verdictFor({ daysMeasured, before, after });

  it("is measuring until 28 days exist", () => {
    expect(verdict(side(10), side(100), 27)).toBe("measuring");
  });

  it("worked: clicks up by 20 percent and 3", () => {
    expect(verdict(side(10), side(13))).toBe("worked");
    expect(verdict(side(10), side(12))).toBe("none");
    expect(verdict(side(100), side(119))).toBe("none");
    expect(verdict(side(100), side(120))).toBe("worked");
  });

  it("worked: from zero clicks, three more suffice", () => {
    expect(verdict(side(0), side(3))).toBe("worked");
    expect(verdict(side(0), side(2))).toBe("none");
  });

  it("worked: position improved by a full place", () => {
    expect(verdict(side(50, 8.2), side(50, 7.2))).toBe("worked");
    expect(verdict(side(50, 8.2), side(50, 7.3))).toBe("none");
    expect(verdict(side(50, null), side(50, 3))).toBe("none");
  });

  it("worse: clicks down by 20 percent and 3", () => {
    expect(verdict(side(10), side(7))).toBe("worse");
    expect(verdict(side(10), side(8))).toBe("none");
    expect(verdict(side(100), side(81))).toBe("none");
    expect(verdict(side(100), side(80))).toBe("worse");
  });

  it("prefers worked when the position improved although clicks fell", () => {
    expect(verdict(side(100, 9), side(70, 5))).toBe("worked");
  });
});
