import { describe, expect, it } from "vitest";

import {
  addDaysIso,
  splitDateRangeIntoWindows,
} from "#server/utils/date-window";

/**
 * These windows decide which rows a bounded backfill reaches. A gap between
 * two of them is not a performance bug — it is rows that never get their
 * `page_id` set, on the only code path that ever sets it, and nothing later
 * notices because a null `page_id` reads as "this page had no traffic then".
 *
 * So the contiguity assertions below are the point of this file, not padding.
 */
describe("splitDateRangeIntoWindows", () => {
  it("returns one window when the range is shorter than the window size", () => {
    expect(splitDateRangeIntoWindows("2026-07-01", "2026-07-10", 90)).toEqual([
      { startDate: "2026-07-01", endDate: "2026-07-10" },
    ]);
  });

  it("returns one single-day window for a one-day range", () => {
    expect(splitDateRangeIntoWindows("2026-07-01", "2026-07-01", 90)).toEqual([
      { startDate: "2026-07-01", endDate: "2026-07-01" },
    ]);
  });

  it("splits an exact multiple into equal, non-overlapping windows", () => {
    const windows = splitDateRangeIntoWindows("2026-01-01", "2026-01-30", 10);
    expect(windows).toEqual([
      { startDate: "2026-01-01", endDate: "2026-01-10" },
      { startDate: "2026-01-11", endDate: "2026-01-20" },
      { startDate: "2026-01-21", endDate: "2026-01-30" },
    ]);
  });

  it("clamps the final window to the requested end rather than overshooting", () => {
    const windows = splitDateRangeIntoWindows("2026-01-01", "2026-01-25", 10);
    expect(windows.at(-1)).toEqual({
      startDate: "2026-01-21",
      endDate: "2026-01-25",
    });
  });

  it("covers every day exactly once — no gap, no overlap", () => {
    // The failure this guards is a one-day gap between windows, which would
    // leave a whole chunk-day's rows unlinked forever while every window
    // individually looked correct.
    const windows = splitDateRangeIntoWindows("2025-03-01", "2026-07-29", 90);

    expect(windows[0]!.startDate).toBe("2025-03-01");
    expect(windows.at(-1)!.endDate).toBe("2026-07-29");

    for (let i = 1; i < windows.length; i += 1) {
      const previousEnd = windows[i - 1]!.endDate;
      const currentStart = windows[i]!.startDate;
      expect(currentStart).toBe(addDaysIso(previousEnd, 1));
    }
  });

  it("crosses month, year and leap-day boundaries without drifting", () => {
    // 2028 is a leap year; a window walk built on naive month arithmetic
    // would skip or duplicate 2028-02-29.
    const windows = splitDateRangeIntoWindows("2028-01-15", "2028-04-15", 30);
    const covered = new Set<string>();
    for (const window of windows) {
      let day = window.startDate;
      while (day <= window.endDate) {
        expect(covered.has(day)).toBe(false); // no overlap
        covered.add(day);
        day = addDaysIso(day, 1);
      }
    }
    expect(covered.has("2028-02-29")).toBe(true);
    expect(covered.size).toBe(92); // Jan 15 -> Apr 15 inclusive, leap year
  });

  it("returns nothing for an inverted range rather than one degenerate pass", () => {
    expect(splitDateRangeIntoWindows("2026-07-10", "2026-07-01", 90)).toEqual(
      [],
    );
  });

  it("refuses a non-positive window size instead of looping forever", () => {
    expect(() =>
      splitDateRangeIntoWindows("2026-01-01", "2026-12-31", 0),
    ).toThrow(/positive/);
  });
});
