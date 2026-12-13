import { describe, expect, it } from "vitest";

import {
  addTotals,
  EMPTY_ANALYTICS_TOTALS,
  engagementRate,
} from "../analytics-metrics";

describe("engagementRate", () => {
  it("derives the rate from the summed counts, not from daily rates", () => {
    // Day 1: 200 sessions, 100 engaged (50 %). Day 2: 100 sessions, 20 engaged (20 %).
    const total = addTotals(
      { ...EMPTY_ANALYTICS_TOTALS, sessions: 200, engagedSessions: 100 },
      { ...EMPTY_ANALYTICS_TOTALS, sessions: 100, engagedSessions: 20 },
    );
    expect(engagementRate(total.engagedSessions, total.sessions)).toBeCloseTo(
      0.4,
    );
  });

  it("is null without sessions", () => {
    expect(engagementRate(0, 0)).toBeNull();
  });
});
