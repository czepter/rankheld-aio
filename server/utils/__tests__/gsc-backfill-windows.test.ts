import { describe, expect, it } from "vitest";

import {
  gscBackfillStartDate,
  gscBackfillWindows,
} from "#server/utils/gsc-backfill-windows";

const dayAfter = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

describe("gscBackfillWindows", () => {
  it.each([
    [1, 1],
    [3, 1],
    [4, 2],
    [16, 6],
  ])("cuts %i months into %i windows", (months, count) => {
    expect(gscBackfillWindows("2026-07-15", months)).toHaveLength(count);
  });

  it("returns the windows newest first", () => {
    expect(gscBackfillWindows("2026-07-15", 4)).toEqual([
      { startDate: "2026-04-15", endDate: "2026-07-15" },
      { startDate: "2026-03-15", endDate: "2026-04-14" },
    ]);
  });

  it.each([
    ["2026-05-31", 3, "2026-02-28"],
    ["2028-05-31", 3, "2028-02-29"],
    ["2026-03-31", 1, "2026-02-28"],
    ["2028-02-29", 12, "2027-02-28"],
    ["2026-01-15", 1, "2025-12-15"],
    ["2026-07-15", 16, "2025-03-15"],
  ])("clamps %s minus %i months to %s", (today, months, expected) => {
    expect(gscBackfillStartDate(today, months)).toBe(expected);
  });

  it.each([
    "2026-05-31",
    "2026-03-31",
    "2028-02-29",
    "2026-01-02",
    "2026-07-15",
  ])("covers the whole range from %s without gap or overlap", (today) => {
    for (let months = 1; months <= 16; months++) {
      const windows = gscBackfillWindows(today, months);
      expect(windows[0]!.endDate).toBe(today);
      expect(windows.at(-1)!.startDate).toBe(
        gscBackfillStartDate(today, months),
      );
      for (const [index, window] of windows.entries()) {
        expect(window.startDate <= window.endDate).toBe(true);
        if (index > 0) {
          expect(dayAfter(window.endDate)).toBe(windows[index - 1]!.startDate);
        }
      }
    }
  });
});
