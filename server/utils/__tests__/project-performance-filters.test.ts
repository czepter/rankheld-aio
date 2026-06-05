import { describe, expect, it } from "vitest";

import { getProjectPerformanceSinceDate } from "../project-performance-filters";

describe("project performance request filters", () => {
  it("uses calendar months from the latest available GSC date", () => {
    expect(getProjectPerformanceSinceDate("3m", "2026-06-01")).toBe(
      "2026-03-02",
    );
  });
});
