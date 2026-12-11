import { describe, expect, it } from "vitest";

import {
  adsAcceptsKeyword,
  adsVolumePriceUsd,
  labsPriceUsd,
} from "../keyword-research-price";

describe("keyword research prices", () => {
  it("prices a Labs call as one task plus every row", () => {
    // $0.012 + 75 rows x $0.00012
    expect(labsPriceUsd(75, false)).toBe(0.021);
    expect(labsPriceUsd(150, false)).toBe(0.03);
  });

  it("doubles the Labs price with clickstream", () => {
    expect(labsPriceUsd(150, true)).toBe(0.06);
  });

  it("prices Google Ads per task of 1,000 keywords", () => {
    expect(adsVolumePriceUsd(1)).toBe(0.09);
    expect(adsVolumePriceUsd(1000)).toBe(0.09);
    expect(adsVolumePriceUsd(1001)).toBe(0.18);
    expect(adsVolumePriceUsd(0)).toBe(0);
  });

  it("knows which keywords the Google Ads endpoint refuses", () => {
    expect(adsAcceptsKeyword("jena hotel")).toBe(true);
    expect(adsAcceptsKeyword("x".repeat(81))).toBe(false);
    expect(adsAcceptsKeyword("a b c d e f g h i j k")).toBe(false);
  });
});
