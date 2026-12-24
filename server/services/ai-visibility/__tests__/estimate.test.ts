import { describe, expect, it } from "vitest";

import {
  aiVisibilityMonthlyEstimate,
  isoWeekStart,
} from "~~/shared/utils/ai-visibility";

import { AI_ENGINES } from "../engines";

const engines = Object.values(AI_ENGINES);

describe("aiVisibilityMonthlyEstimate", () => {
  it("counts questions × three engines × price × 52/12, at most five runs", () => {
    const estimate = aiVisibilityMonthlyEstimate({
      activeQuestions: 10,
      engines,
    });
    expect(estimate.expectedUsd).toBeCloseTo((10 * 3 * 0.0012 * 52) / 12, 8);
    expect(estimate.maxUsd).toBeCloseTo(10 * 3 * 0.0012 * 5, 8);
    expect(estimate.units).toBe(130);
  });

  it("is zero without active questions", () => {
    expect(
      aiVisibilityMonthlyEstimate({ activeQuestions: 0, engines }),
    ).toMatchObject({ expectedUsd: 0, maxUsd: 0, units: 0 });
  });
});

describe("isoWeekStart", () => {
  it.each([
    ["2026-12-21T00:00:00Z", "2026-12-21"],
    ["2026-12-27T23:59:59Z", "2026-12-21"],
    ["2027-01-01T12:00:00Z", "2026-12-28"],
  ])("puts %s in the week of %s", (date, monday) => {
    expect(isoWeekStart(new Date(date))).toBe(monday);
  });
});
