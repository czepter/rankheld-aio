import { describe, expect, it } from "vitest";

import { explicitStrikingDistanceRange } from "#server/utils/striking-distance-filters";

const NONE = { startDate: null, endDate: null };

describe("explicitStrikingDistanceRange", () => {
  it("passes a valid range through", () => {
    expect(explicitStrikingDistanceRange("2026-10-01", "2026-10-28")).toEqual({
      startDate: "2026-10-01",
      endDate: "2026-10-28",
    });
  });

  it("reports no range when none is named, instead of the shared 3-month default", () => {
    expect(explicitStrikingDistanceRange(undefined, undefined)).toEqual(NONE);
  });

  it("reports no range when only one date is named", () => {
    expect(explicitStrikingDistanceRange("2026-10-01", undefined)).toEqual(
      NONE,
    );
    expect(explicitStrikingDistanceRange(undefined, "2026-10-28")).toEqual(
      NONE,
    );
  });

  it("reports no range for dates that are not real days", () => {
    expect(explicitStrikingDistanceRange("2026-02-30", "2026-03-10")).toEqual(
      NONE,
    );
    expect(explicitStrikingDistanceRange("yesterday", "today")).toEqual(NONE);
  });

  it("reports no range when the start lies after the end", () => {
    expect(explicitStrikingDistanceRange("2026-10-28", "2026-10-01")).toEqual(
      NONE,
    );
  });
});
