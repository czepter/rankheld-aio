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
    expect(normalizeProjectPerformanceFilters({})).toEqual(
      DEFAULT_PROJECT_PERFORMANCE_FILTERS,
    );
  });

  it("normalizes valid route query values", () => {
    expect(
      normalizeProjectPerformanceFilters({
        period: "6m",
        searchType: "image",
        country: "deu",
        device: "mobile",
      }),
    ).toEqual({
      period: "6m",
      searchType: "image",
      country: "deu",
      device: "mobile",
    });
  });

  it("uses the first valid value from array query values", () => {
    expect(
      normalizeProjectPerformanceFilters({
        period: ["invalid", "12m"],
        searchType: ["video", "web"],
        country: ["", "usa"],
        device: ["unknown", "desktop"],
      }),
    ).toEqual({
      period: "12m",
      searchType: "video",
      country: "usa",
      device: "desktop",
    });
  });

  it("falls back to defaults for invalid query values", () => {
    expect(
      normalizeProjectPerformanceFilters({
        period: "90d",
        searchType: "shopping",
        country: "germany",
        device: "phone",
      }),
    ).toEqual(DEFAULT_PROJECT_PERFORMANCE_FILTERS);
  });

  it("serializes filter state to a string-only query object", () => {
    expect(
      projectPerformanceFiltersToQuery({
        period: "12m",
        searchType: "news",
        country: "che",
        device: "tablet",
      }),
    ).toEqual({
      period: "12m",
      searchType: "news",
      country: "che",
      device: "tablet",
    });
  });

  it("normalizes before serializing partial or invalid filter state", () => {
    expect(
      projectPerformanceFiltersToQuery({
        period: "invalid",
        country: "all",
      }),
    ).toEqual({
      period: "3m",
      searchType: "web",
      country: "all",
      device: "all",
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
