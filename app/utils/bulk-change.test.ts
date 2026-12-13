import { describe, expect, it } from "vitest";

import { measurementsPerMonth } from "../../shared/utils/serp-cost-estimate";
import { addedMeasurements } from "./bulk-change";

const low = { active: true, fetchFrequency: "low" as const };
const high = { active: true, fetchFrequency: "high" as const };
const off = { active: false, fetchFrequency: "low" as const };
const per = (frequency: "low" | "high") => measurementsPerMonth(frequency);

describe("addedMeasurements", () => {
  it("counts what a faster cadence adds, not for inactive rows", () => {
    expect(
      addedMeasurements([low, off], { ids: [], fetchFrequency: "high" }),
    ).toBe(Math.round(per("high") - per("low")));
  });

  it("counts reactivated rows at their own cadence", () => {
    expect(addedMeasurements([low, off], { ids: [], active: true })).toBe(
      Math.round(per("low")),
    );
  });

  it("is never negative", () => {
    expect(addedMeasurements([high], { ids: [], fetchFrequency: "low" })).toBe(
      0,
    );
  });
});
