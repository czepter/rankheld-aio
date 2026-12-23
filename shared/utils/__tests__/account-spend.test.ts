import { describe, expect, it } from "vitest";

import { plannedMonthExceeds } from "../account-spend";
import { serpTaskUsd } from "../serp-cost-estimate";

describe("plannedMonthExceeds", () => {
  it("refuses only a rise that lands above the cap", () => {
    expect(plannedMonthExceeds(1, 0.5, 1)).toBe(false);
    expect(plannedMonthExceeds(1, 0.5, 1.01)).toBe(true);
    expect(plannedMonthExceeds(1, 1.5, 1.6)).toBe(true);
  });

  it("allows lowering or keeping a plan that is above the cap", () => {
    expect(plannedMonthExceeds(1, 3, 2)).toBe(false);
    expect(plannedMonthExceeds(1, 3, 3)).toBe(false);
  });

  it("ignores floating point noise", () => {
    expect(plannedMonthExceeds(0.3, 0, 0.1 + 0.2)).toBe(false);
  });

  it("refuses a deeper measurement that the same keywords would not fit", () => {
    const month = (depth: number) =>
      30 * serpTaskUsd({ depth, hasOperator: false });
    expect(plannedMonthExceeds(0.1, 0, month(20))).toBe(false);
    expect(plannedMonthExceeds(0.1, month(20), month(100))).toBe(true);
  });
});
