import { describe, expect, it } from "vitest";

import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceDefaultDateRange,
  normalizeProjectPerformanceRequestDateRange,
} from "../project-performance-filters";

describe("project performance request filters", () => {
  it("uses calendar months from the latest available GSC date", () => {
    expect(getProjectPerformanceDefaultDateRange("2026-06-01")).toEqual({
      startDate: "2026-03-02",
      endDate: "2026-06-01",
    });
  });

  it("normalizes explicit request dates", () => {
    expect(
      normalizeProjectPerformanceRequestDateRange({
        startDate: "2026-01-10",
        endDate: "2026-02-20",
      }),
    ).toEqual({
      startDate: "2026-01-10",
      endDate: "2026-02-20",
    });
  });

  it("falls back when request dates are invalid or reversed", () => {
    expect(
      normalizeProjectPerformanceRequestDateRange(
        {
          startDate: "2026-02-20",
          endDate: "2026-01-10",
        },
        "2026-06-01",
      ),
    ).toEqual({
      startDate: "2026-03-02",
      endDate: "2026-06-01",
    });
  });

  it("builds comparison ranges from explicit dates", () => {
    expect(
      getProjectPerformanceComparisonDateRange({
        startDate: "2026-03-06",
        endDate: "2026-06-05",
        compare: "previous",
      }),
    ).toEqual({
      startDate: "2025-12-04",
      endDate: "2026-03-05",
    });

    expect(
      getProjectPerformanceComparisonDateRange({
        startDate: "2026-03-06",
        endDate: "2026-06-05",
        compare: "year",
      }),
    ).toEqual({
      startDate: "2025-03-06",
      endDate: "2025-06-05",
    });
  });
});
