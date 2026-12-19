import { describe, expect, it } from "vitest";

import {
  deltaTone,
  formatCountDelta,
  formatPercentDelta,
  formatPointDelta,
  formatPositionDelta,
} from "../rh-delta";
import { englishT, germanT } from "../../../app/test/locale-t";

describe("deltaTone", () => {
  it("paints a rise as better by default and a fall as worse", () => {
    expect(deltaTone(3)).toBe("better");
    expect(deltaTone(-3)).toBe("worse");
  });

  it("turns around where lower is better, as for position and errors", () => {
    expect(deltaTone(-0.8, { lowerIsBetter: true })).toBe("better");
    expect(deltaTone(10, { lowerIsBetter: true })).toBe("worse");
  });

  it("stays neutral for zero, null and non-numbers", () => {
    expect(deltaTone(0)).toBe("neutral");
    expect(deltaTone(-0, { lowerIsBetter: true })).toBe("neutral");
    expect(deltaTone(null)).toBe("neutral");
    expect(deltaTone(Number.NaN)).toBe("neutral");
  });

  it("is neutral when the change prints as zero", () => {
    expect(deltaTone(0.04, { digits: 1 })).toBe("neutral");
    expect(deltaTone(0.4, { digits: 0 })).toBe("neutral");
    expect(deltaTone(0.06, { digits: 1 })).toBe("better");
  });
});

describe("delta formatters", () => {
  it("writes percent changes with one decimal", () => {
    expect(formatPercentDelta(12.4)).toBe("+12,4 %");
    expect(formatPercentDelta(-3)).toBe("−3,0 %");
    expect(formatPercentDelta(0.04)).toBe("±0");
    expect(formatPercentDelta(null)).toBe("—");
  });

  it("writes point changes with up to two decimals", () => {
    expect(formatPointDelta(germanT, 0.11)).toBe("+0,11 Punkte");
    expect(formatPointDelta(germanT, 3)).toBe("+3 Punkte");
    expect(formatPointDelta(germanT, -1)).toBe("−1 Punkt");
    // The noun follows the printed number, not the unrounded one.
    expect(formatPointDelta(germanT, 0.9999)).toBe("+1 Punkt");
    expect(formatPointDelta(germanT, 0)).toBe("±0");
    expect(formatPointDelta(germanT, null)).toBe("—");
  });

  it("writes counts as whole numbers with thousands separators", () => {
    expect(formatCountDelta(3)).toBe("+3");
    expect(formatCountDelta(-1250)).toBe("−1.250");
    expect(formatCountDelta(0)).toBe("±0");
    expect(formatCountDelta(null)).toBe("—");
  });

  it("writes positions in words, where a negative change is better", () => {
    expect(formatPositionDelta(germanT, -0.8)).toBe("0,8 besser");
    expect(formatPositionDelta(germanT, 0.8)).toBe("0,8 schlechter");
    expect(formatPositionDelta(germanT, -2)).toBe("2,0 besser");
    expect(formatPositionDelta(germanT, 0.02)).toBe("±0");
    expect(formatPositionDelta(germanT, null)).toBe("—");
  });
});

describe("delta words in English", () => {
  it("writes better and worse, and points in the right number", () => {
    expect(formatPositionDelta(englishT, -0.8)).toBe("0,8 better");
    expect(formatPositionDelta(englishT, 2)).toBe("2,0 worse");
    expect(formatPointDelta(englishT, -1)).toBe("−1 point");
    expect(formatPointDelta(englishT, 2)).toBe("+2 points");
    expect(formatPointDelta(englishT, 1.5)).toBe("+1,5 points");
  });
});
