import { describe, expect, it } from "vitest";

import { OPPORTUNITY_WEIGHTS, scoreParts } from "../opportunity-score";
import {
  bestSerpPosition,
  isInSerpBand,
  scoreSerpKeywords,
  serpKeywordWeights,
} from "../serp-keyword-score";
import { STRIKING_DISTANCE_SCORE_WEIGHTS } from "../striking-distance";

describe("bestSerpPosition", () => {
  it("takes the better of the two devices", () => {
    expect(bestSerpPosition(7, 9)).toBe(7);
    expect(bestSerpPosition(12, 8)).toBe(8);
  });

  it("falls back to the device that ranks, and to null when none does", () => {
    expect(bestSerpPosition(null, 6)).toBe(6);
    expect(bestSerpPosition(6, null)).toBe(6);
    expect(bestSerpPosition(null, null)).toBeNull();
  });
});

describe("isInSerpBand", () => {
  it("includes position 4 and 20 and nothing outside", () => {
    expect(isInSerpBand(4)).toBe(true);
    expect(isInSerpBand(20)).toBe(true);
    expect(isInSerpBand(3)).toBe(false);
    expect(isInSerpBand(21)).toBe(false);
    expect(isInSerpBand(null)).toBe(false);
  });
});

describe("serpKeywordWeights", () => {
  it("uses the weights of the query score", () => {
    expect(serpKeywordWeights(true)).toBe(OPPORTUNITY_WEIGHTS);
    expect(serpKeywordWeights(false)).toBe(
      STRIKING_DISTANCE_SCORE_WEIGHTS.withoutAnalytics,
    );
  });
});

describe("scoreSerpKeywords", () => {
  it("is the query score with the search volume as demand", () => {
    const items = [
      { searchVolume: 2400, value: 51, bestPosition: 5 },
      { searchVolume: 1300, value: 34, bestPosition: 7 },
      { searchVolume: 390, value: null, bestPosition: 11 },
    ];

    const expected = scoreParts(
      [
        { demand: 2400, value: 51, reach: 16 / 17 },
        { demand: 1300, value: 34, reach: 14 / 17 },
        { demand: 390, value: null, reach: 10 / 17 },
      ],
      OPPORTUNITY_WEIGHTS,
    );

    expect(scoreSerpKeywords(items, true)).toEqual(expected);
  });

  it("ranks the keyword with more volume, value and a better position first", () => {
    const [top, low] = scoreSerpKeywords(
      [
        { searchVolume: 3000, value: 40, bestPosition: 4 },
        { searchVolume: 300, value: 2, bestPosition: 19 },
      ],
      true,
    );

    expect(top!.score).toBeGreaterThan(low!.score);
    expect(top!.demandPct).toBeGreaterThan(low!.demandPct);
    expect(top!.reachPct).toBeGreaterThan(low!.reachPct);
  });

  it("counts a missing search volume as no demand", () => {
    const [known, unknown] = scoreSerpKeywords(
      [
        { searchVolume: 100, value: null, bestPosition: 8 },
        { searchVolume: null, value: null, bestPosition: 8 },
      ],
      false,
    );

    expect(known!.demandPct).toBeGreaterThan(unknown!.demandPct);
  });

  it("leaves out the value part without analytics and keeps the scale at 100", () => {
    const [only] = scoreSerpKeywords(
      [{ searchVolume: 500, value: null, bestPosition: 4 }],
      false,
    );

    expect(only!.valuePct).toBeNull();
    // One item: every percentile is 0.5, weights 0.7 and 0.3.
    expect(only!.score).toBe(50);
  });

  it("gives a value-less keyword a value part of 0 next to one with a value", () => {
    const [with_, without] = scoreSerpKeywords(
      [
        { searchVolume: 800, value: 10, bestPosition: 6 },
        { searchVolume: 800, value: null, bestPosition: 6 },
      ],
      true,
    );

    expect(with_!.valuePct).not.toBeNull();
    expect(without!.valuePct).toBeNull();
    expect(with_!.score).toBeGreaterThan(without!.score);
  });
});
