import { describe, expect, it } from "vitest";

import {
  AI_VISIBILITY_MAX_RUNS_PER_MONTH,
  aiVisibilityMonthlyEstimate,
  aiVisibilityRunEstimate,
  isoWeekStart,
} from "~~/shared/utils/ai-visibility";

import { AI_ENGINES } from "../engines";

const engines = Object.values(AI_ENGINES);

describe("aiVisibilityMonthlyEstimate", () => {
  it("counts questions × three engines × price × 52/12, at most six runs", () => {
    const estimate = aiVisibilityMonthlyEstimate({
      activeQuestions: 10,
      engines,
    });
    expect(estimate.expectedUsd).toBeCloseTo((10 * 3 * 0.0012 * 52) / 12, 8);
    expect(estimate.maxUsd).toBeCloseTo(10 * 3 * 0.0012 * 6, 8);
    expect(estimate.units).toBe(130);
  });

  it("holds the six runs of a month that starts on a Saturday", () => {
    // August 2026 starts on a Saturday. Switched on that day, the first run
    // falls on the 1st, then come the five Mondays (3, 10, 17, 24, 31).
    const runs = [new Date("2026-08-01T10:00:00Z")];
    for (let day = 3; day <= 31; day += 7) {
      runs.push(new Date(Date.UTC(2026, 7, day, 4)));
    }
    expect(runs.every((run) => run.getUTCMonth() === 7)).toBe(true);
    expect(runs.slice(1).every((run) => run.getUTCDay() === 1)).toBe(true);
    // The first run and the Monday after it fall into different ISO weeks,
    // so both are runs of their own.
    expect(new Set(runs.map(isoWeekStart)).size).toBe(6);
    expect(AI_VISIBILITY_MAX_RUNS_PER_MONTH).toBe(runs.length);
  });

  it("prices one run as questions × engines × price", () => {
    expect(
      aiVisibilityRunEstimate({ activeQuestions: 4, engines }),
    ).toMatchObject({
      expectedUsd: 4 * 3 * 0.0012,
      maxUsd: 4 * 3 * 0.0012,
      units: 12,
    });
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
