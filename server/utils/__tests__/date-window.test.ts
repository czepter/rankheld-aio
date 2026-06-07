import { describe, expect, it } from "vitest";

import { previousWindow, subtractDaysIso } from "../date-window";

describe("subtractDaysIso", () => {
  it("subtracts days within the same year", () => {
    expect(subtractDaysIso("2026-03-08", 90)).toBe("2025-12-08");
  });

  it("crosses a year boundary", () => {
    expect(subtractDaysIso("2026-01-05", 10)).toBe("2025-12-26");
  });

  it("lands on a leap day", () => {
    expect(subtractDaysIso("2024-03-01", 1)).toBe("2024-02-29");
  });
});

describe("previousWindow", () => {
  it("returns the equal-length window ending the day before the start", () => {
    // 7-day window -> preceding 7 days, contiguous and non-overlapping.
    expect(previousWindow("2026-03-08", "2026-03-14")).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-07",
    });
  });

  it("handles a single-day window", () => {
    expect(previousWindow("2026-03-08", "2026-03-08")).toEqual({
      startDate: "2026-03-07",
      endDate: "2026-03-07",
    });
  });
});
