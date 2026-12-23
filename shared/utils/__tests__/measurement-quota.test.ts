import { describe, expect, it } from "vitest";

import {
  evaluateMeasurementQuota,
  usedWeeklyMeasurements,
  weeklyMeasurements,
} from "../measurement-quota";

describe("weeklyMeasurements", () => {
  it.each([
    ["high", 7],
    ["medium", 1],
    ["low", 1],
    ["something else", 1],
  ])("counts %s as %i a week", (frequency, expected) => {
    expect(weeklyMeasurements(frequency)).toBe(expected);
  });
});

describe("usedWeeklyMeasurements", () => {
  it("sums the active rows by their cadence", () => {
    expect(
      usedWeeklyMeasurements([
        { active: true, fetchFrequency: "high" },
        { active: true, fetchFrequency: "medium" },
        { active: true, fetchFrequency: "low" },
        { active: false, fetchFrequency: "high" },
      ]),
    ).toBe(9);
    expect(usedWeeklyMeasurements([])).toBe(0);
  });
});

describe("evaluateMeasurementQuota", () => {
  it("allows exactly the limit and refuses one more", () => {
    expect(evaluateMeasurementQuota(70, 63, 70)).toEqual({
      used: 63,
      requested: 7,
      after: 70,
      limit: 70,
      free: 7,
      exceeds: false,
    });
    expect(evaluateMeasurementQuota(70, 63, 71).exceeds).toBe(true);
  });

  it("lets an account over its limit keep or lower its usage", () => {
    expect(evaluateMeasurementQuota(10, 20, 14)).toMatchObject({
      requested: -6,
      free: 0,
      exceeds: false,
    });
    expect(evaluateMeasurementQuota(10, 20, 20).exceeds).toBe(false);
    expect(evaluateMeasurementQuota(10, 20, 21).exceeds).toBe(true);
  });
});
