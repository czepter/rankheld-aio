import { describe, expect, it } from "vitest";
import { sumCostBySerpKeywordId } from "#server/services/admin/dataforseo";

describe("sumCostBySerpKeywordId", () => {
  it("sums cost per unit from raw event summaries", () => {
    const rows = [
      { summary: { serpKeywordId: 1, cost: 0.006 } },
      { summary: { serpKeywordId: 1, cost: 0.006 } },
      { summary: { serpKeywordId: 2, cost: 0.01 } },
      { summary: { serpKeywordId: 3 } }, // no cost field — skipped
      { summary: null },
    ];
    const result = sumCostBySerpKeywordId(rows);
    expect(result.get(1)).toBeCloseTo(0.012, 5);
    expect(result.get(2)).toBeCloseTo(0.01, 5);
    expect(result.has(3)).toBe(false);
  });
});
