import { describe, expect, it, vi } from "vitest";

import { isProviderCostPeriod, periodRange } from "../provider-costs";

vi.mock("#server/repositories/provider-cost.repo", () => ({}));

const now = new Date("2026-12-11T15:30:00.000Z");

describe("periodRange", () => {
  it("today is the current UTC day", () => {
    expect(periodRange("today", now)).toEqual({
      since: "2026-12-11",
      until: "2026-12-11",
    });
  });

  it("month starts on the first of the UTC month", () => {
    expect(periodRange("month", now)).toEqual({
      since: "2026-12-01",
      until: "2026-12-11",
    });
  });

  it("90d covers 90 days including today", () => {
    expect(periodRange("90d", now)).toEqual({
      since: "2026-09-13",
      until: "2026-12-11",
    });
  });

  it("uses the UTC day near midnight", () => {
    expect(
      periodRange("today", new Date("2026-12-11T23:59:59.000Z")).until,
    ).toBe("2026-12-11");
    expect(
      periodRange("today", new Date("2026-12-12T00:00:01.000Z")).until,
    ).toBe("2026-12-12");
  });
});

describe("isProviderCostPeriod", () => {
  it("accepts the three periods only", () => {
    expect(isProviderCostPeriod("today")).toBe(true);
    expect(isProviderCostPeriod("month")).toBe(true);
    expect(isProviderCostPeriod("90d")).toBe(true);
    expect(isProviderCostPeriod("year")).toBe(false);
    expect(isProviderCostPeriod(undefined)).toBe(false);
  });
});
