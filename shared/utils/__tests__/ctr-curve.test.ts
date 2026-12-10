import { describe, expect, it } from "vitest";

import { DEFAULT_CTR_CURVE, expectedCtr } from "../ctr-curve";

describe("expectedCtr", () => {
  it("reads the curve at whole ranks", () => {
    expect(expectedCtr(1)).toBe(0.28);
    expect(expectedCtr(5)).toBe(0.06);
    expect(expectedCtr(20)).toBe(0.007);
  });

  it("rounds to the nearest rank", () => {
    expect(expectedCtr(4.49)).toBe(DEFAULT_CTR_CURVE[4]);
    expect(expectedCtr(4.5)).toBe(DEFAULT_CTR_CURVE[5]);
    expect(expectedCtr(5.4)).toBe(DEFAULT_CTR_CURVE[5]);
  });

  it("clamps below rank 1 and returns 0 beyond rank 20", () => {
    expect(expectedCtr(0.2)).toBe(0.28);
    expect(expectedCtr(-3)).toBe(0.28);
    expect(expectedCtr(20.4)).toBe(0.007);
    expect(expectedCtr(20.5)).toBe(0);
    expect(expectedCtr(80)).toBe(0);
  });

  it("never rises with the rank", () => {
    const values = Array.from({ length: 20 }, (_, i) => expectedCtr(i + 1));
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i]!).toBeLessThanOrEqual(values[i - 1]!);
    }
  });
});
