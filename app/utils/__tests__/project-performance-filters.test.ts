import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROJECT_PERFORMANCE_FILTERS,
  getProjectPerformancePeriodDateRange,
  getProjectPerformancePeriodFromDateRange,
  normalizeProjectPerformanceFilters,
  projectPerformanceFiltersToQuery,
} from "../project-performance-filters";

describe("project performance filter helpers", () => {
  it("uses conservative defaults for an empty route query", () => {
    expect(
      normalizeProjectPerformanceFilters(
        {},
        new Date("2026-06-05T12:00:00.000Z"),
      ),
    ).toEqual({
      ...DEFAULT_PROJECT_PERFORMANCE_FILTERS,
      startDate: "2026-03-06",
      endDate: "2026-06-05",
    });
  });

  it("normalizes valid route query values", () => {
    expect(
      normalizeProjectPerformanceFilters({
        searchType: "image",
        country: "deu",
        device: "mobile",
        startDate: "2025-12-06",
        endDate: "2026-06-05",
        compare: "year",
      }),
    ).toEqual({
      searchType: "image",
      country: "deu",
      device: "mobile",
      startDate: "2025-12-06",
      endDate: "2026-06-05",
      compare: "year",
    });
  });

  it("uses the first valid value from array query values", () => {
    expect(
      normalizeProjectPerformanceFilters({
        searchType: ["video", "web"],
        country: ["", "usa"],
        device: ["unknown", "desktop"],
        startDate: ["bad", "2025-06-01"],
        endDate: ["", "2026-06-01"],
        compare: ["invalid", "previous"],
      }),
    ).toEqual({
      searchType: "video",
      country: "usa",
      device: "desktop",
      startDate: "2025-06-01",
      endDate: "2026-06-01",
      compare: "previous",
    });
  });

  it("falls back to defaults for invalid query values", () => {
    expect(
      normalizeProjectPerformanceFilters(
        {
          searchType: "shopping",
          country: "germany",
          device: "phone",
          startDate: "2026-06-05",
          endDate: "2026-03-06",
          compare: "quarter",
        },
        new Date("2026-06-05T12:00:00.000Z"),
      ),
    ).toEqual({
      ...DEFAULT_PROJECT_PERFORMANCE_FILTERS,
      startDate: "2026-03-06",
      endDate: "2026-06-05",
    });
  });

  it("serializes filter state to a string-only query object", () => {
    expect(
      projectPerformanceFiltersToQuery({
        searchType: "news",
        country: "che",
        device: "tablet",
        startDate: "2025-06-06",
        endDate: "2026-06-05",
        compare: "year",
      }),
    ).toEqual({
      searchType: "news",
      country: "che",
      device: "tablet",
      startDate: "2025-06-06",
      endDate: "2026-06-05",
      compare: "year",
    });
  });

  it("normalizes before serializing partial or invalid filter state", () => {
    expect(
      projectPerformanceFiltersToQuery(
        {
          country: "all",
          compare: "invalid",
        },
        new Date("2026-06-05T12:00:00.000Z"),
      ),
    ).toEqual({
      searchType: "web",
      country: "all",
      device: "all",
      startDate: "2026-03-06",
      endDate: "2026-06-05",
      compare: "previous",
    });
  });

  it("maps period filters to date ranges ending today", () => {
    expect(
      getProjectPerformancePeriodDateRange(
        "3m",
        new Date("2026-06-04T12:00:00.000Z"),
      ),
    ).toEqual({
      start: "2026-03-05",
      end: "2026-06-04",
    });
  });

  it("uses calendar months for month period filters", () => {
    expect(
      getProjectPerformancePeriodDateRange(
        "3m",
        new Date("2026-06-01T12:00:00.000Z"),
      ),
    ).toEqual({
      start: "2026-03-02",
      end: "2026-06-01",
    });
  });

  it("maps exact date ranges back to period filters", () => {
    expect(
      getProjectPerformancePeriodFromDateRange(
        { start: "2026-05-05", end: "2026-06-04" },
        new Date("2026-06-04T12:00:00.000Z"),
      ),
    ).toBe("1m");
  });
});
