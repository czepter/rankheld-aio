import { describe, expect, it } from "vitest";
import { summarizeDataForSeoSpend } from "#server/services/admin/dataforseo";

describe("summarizeDataForSeoSpend", () => {
  it("sums today, month, and builds a daily trend from cost rows", () => {
    const today = new Date().toISOString().slice(0, 10);
    const rows = [
      { date: today, cost: 0.006 },
      { date: today, cost: 0.006 },
      { date: "2020-01-01", cost: 1.2 },
    ];
    const result = summarizeDataForSeoSpend(rows, today);
    expect(result.today).toBeCloseTo(0.012, 5);
    expect(result.month).toBeCloseTo(0.012, 5); // 2020-01-01 is outside "this month"
    expect(result.trend).toEqual([
      { date: "2020-01-01", cost: 1.2 },
      { date: today, cost: 0.012 },
    ]);
  });

  it("returns zeros for an empty row set", () => {
    const result = summarizeDataForSeoSpend([], "2026-07-18");
    expect(result).toEqual({ today: 0, month: 0, trend: [] });
  });
});
