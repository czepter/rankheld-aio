import { describe, expect, it } from "vitest";

import { monthRanges } from "../month-ranges";

describe("monthRanges", () => {
  it("covers a partial first and last month", () => {
    expect(monthRanges("2026-01-20", "2026-03-05")).toEqual([
      { startDate: "2026-01-20", endDate: "2026-01-31" },
      { startDate: "2026-02-01", endDate: "2026-02-28" },
      { startDate: "2026-03-01", endDate: "2026-03-05" },
    ]);
  });

  it("handles one day and a leap February", () => {
    expect(monthRanges("2028-02-10", "2028-02-10")).toEqual([
      { startDate: "2028-02-10", endDate: "2028-02-10" },
    ]);
    expect(monthRanges("2028-02-01", "2028-03-01")).toEqual([
      { startDate: "2028-02-01", endDate: "2028-02-29" },
      { startDate: "2028-03-01", endDate: "2028-03-01" },
    ]);
  });

  it("crosses a year", () => {
    expect(monthRanges("2026-12-15", "2027-01-02")).toEqual([
      { startDate: "2026-12-15", endDate: "2026-12-31" },
      { startDate: "2027-01-01", endDate: "2027-01-02" },
    ]);
  });

  it("is empty when first is after last", () => {
    expect(monthRanges("2026-02-02", "2026-02-01")).toEqual([]);
  });
});
