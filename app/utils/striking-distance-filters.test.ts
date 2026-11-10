import { describe, expect, it } from "vitest";

import { normalizeProjectPerformanceFilters } from "~/utils/project-performance-filters";
import { withStrikingDistanceDefaultRange } from "~/utils/striking-distance-filters";

const TODAY = new Date("2026-11-10T09:30:00Z");

describe("withStrikingDistanceDefaultRange", () => {
  it("fills in the last 28 days when the URL names no dates", () => {
    expect(withStrikingDistanceDefaultRange({}, TODAY)).toEqual({
      startDate: "2026-10-14",
      endDate: "2026-11-10",
    });
  });

  it("keeps the other filters when it fills in the range", () => {
    const filled = withStrikingDistanceDefaultRange(
      { country: "deu", compare: "year" },
      TODAY,
    );

    expect(filled).toMatchObject({ country: "deu", compare: "year" });
    expect(normalizeProjectPerformanceFilters(filled, TODAY)).toMatchObject({
      country: "deu",
      compare: "year",
      startDate: "2026-10-14",
      endDate: "2026-11-10",
    });
  });

  it("leaves a valid range untouched", () => {
    const query = { startDate: "2026-09-01", endDate: "2026-09-30" };

    expect(withStrikingDistanceDefaultRange(query, TODAY)).toBe(query);
  });

  it("replaces a half-specified or invalid range", () => {
    for (const query of [
      { startDate: "2026-09-01" },
      { startDate: "2026-02-30", endDate: "2026-03-10" },
      { startDate: "2026-10-01", endDate: "2026-09-01" },
    ]) {
      expect(withStrikingDistanceDefaultRange(query, TODAY)).toMatchObject({
        startDate: "2026-10-14",
        endDate: "2026-11-10",
      });
    }
  });

  it("does not change what the shared 3-month default produces without it", () => {
    // The shared normalizer is left alone: without this step it still answers
    // with three months, which is exactly why the step exists.
    expect(normalizeProjectPerformanceFilters({}, TODAY).startDate).not.toBe(
      "2026-10-14",
    );
  });
});
