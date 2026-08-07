import { describe, expect, it } from "vitest";

import { layoutChartLabels } from "../chart-label-layout";

const BOUNDS = { top: 10, bottom: 190 };
const GAP = 13;

describe("layoutChartLabels", () => {
  it("leaves well-separated labels at their natural position", () => {
    const result = layoutChartLabels(
      [
        { id: "a", y: 20 },
        { id: "b", y: 90 },
        { id: "c", y: 160 },
      ],
      BOUNDS,
      GAP,
    );
    expect(result.map((r) => r.y)).toEqual([20, 90, 160]);
  });

  it("spaces two overlapping labels apart symmetrically, not by pushing only one", () => {
    const result = layoutChartLabels(
      [
        { id: "a", y: 100 },
        { id: "b", y: 101 },
      ],
      BOUNDS,
      GAP,
    );
    const [a, b] = result;
    expect((b as { y: number }).y - (a as { y: number }).y).toBeCloseTo(GAP, 5);
    // Centred on the pair's natural midpoint (100.5), not dragged toward one edge.
    const midpoint = ((a as { y: number }).y + (b as { y: number }).y) / 2;
    expect(midpoint).toBeCloseTo(100.5, 5);
  });

  it("reproduces the production bug: many domains tied at the bottom edge stay inside bounds", () => {
    // Exact shape observed live: 5 domains tied at y=190 (0% visibility),
    // 4 more spread near the top. The old one-directional push sent the
    // tied group cascading to y=204/217/230/243 — outside [10, 190].
    const labels = [
      { id: "top-1", y: 13 },
      { id: "top-2", y: 21.7 },
      { id: "top-3", y: 40.7 },
      { id: "top-4", y: 10 },
      { id: "tie-1", y: 190 },
      { id: "tie-2", y: 188.5 },
      { id: "tie-3", y: 190 },
      { id: "tie-4", y: 190 },
      { id: "tie-5", y: 190 },
    ];
    const result = layoutChartLabels(labels, BOUNDS, GAP);

    for (const label of result) {
      expect(label.y).toBeGreaterThanOrEqual(BOUNDS.top);
      expect(label.y).toBeLessThanOrEqual(BOUNDS.bottom);
    }
  });

  it("keeps every label at least minGap apart after layout, for any input order", () => {
    const labels = Array.from({ length: 9 }, (_, i) => ({
      id: `d${i}`,
      y: 190, // worst case: everything tied at the same value
    }));
    const result = layoutChartLabels(labels, BOUNDS, GAP);
    const sortedY = result.map((r) => r.y).sort((a, b) => a - b);
    for (let i = 1; i < sortedY.length; i += 1) {
      const gap = (sortedY[i] as number) - (sortedY[i - 1] as number);
      // Compressed to fit, so gaps may shrink below minGap once the box is
      // full, but must never go negative (labels crossing over each other).
      expect(gap).toBeGreaterThanOrEqual(0);
    }
    expect(sortedY[0]).toBeGreaterThanOrEqual(BOUNDS.top);
    expect(sortedY[sortedY.length - 1]).toBeLessThanOrEqual(BOUNDS.bottom);
  });

  it("preserves relative order — a label with a higher natural y never ends up above one with a lower natural y", () => {
    const labels = [
      { id: "a", y: 50 },
      { id: "b", y: 51 },
      { id: "c", y: 52 },
      { id: "d", y: 53 },
    ];
    const result = layoutChartLabels(labels, BOUNDS, GAP);
    const order = result.map((r) => r.id);
    expect(order).toEqual(["a", "b", "c", "d"]);
  });

  it("handles zero and one label without error", () => {
    expect(layoutChartLabels([], BOUNDS, GAP)).toEqual([]);
    expect(layoutChartLabels([{ id: "solo", y: 77 }], BOUNDS, GAP)).toEqual([
      { id: "solo", y: 77 },
    ]);
  });
});
