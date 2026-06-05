import { describe, expect, it } from "vitest";

import { calculateProjectPerformanceKpiDeltas } from "../project-performance-kpi-deltas";

describe("project performance KPI deltas", () => {
  it("compares the current period against the previous equal period", () => {
    expect(
      calculateProjectPerformanceKpiDeltas(
        {
          totalClicks: 125,
          totalImpressions: 2500,
          avgCtr: 0.05,
          avgPosition: 12.3,
        },
        {
          totalClicks: 100,
          totalImpressions: 3000,
          avgCtr: 0.038,
          avgPosition: 15.7,
        },
      ),
    ).toEqual({
      clicksDeltaPercent: 25,
      impressionsDeltaPercent: -16.7,
      ctrDeltaPoints: 1.2,
      positionDelta: -3.4,
    });
  });

  it("returns null percent deltas when the previous period has no baseline", () => {
    expect(
      calculateProjectPerformanceKpiDeltas(
        {
          totalClicks: 25,
          totalImpressions: 250,
          avgCtr: 0.1,
          avgPosition: 8,
        },
        {
          totalClicks: 0,
          totalImpressions: 0,
          avgCtr: 0,
          avgPosition: 0,
        },
      ),
    ).toEqual({
      clicksDeltaPercent: null,
      impressionsDeltaPercent: null,
      ctrDeltaPoints: null,
      positionDelta: null,
    });
  });
});
