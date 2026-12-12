import { describe, expect, it } from "vitest";

import {
  adsAcceptsKeyword,
  adsVolumePriceUsd,
  keywordWithinLimits,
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

  it("refuses the characters the provider's help article names", () => {
    for (const keyword of [
      "hotel, jena",
      "hotel! jena",
      "mail@jena",
      "50% jena",
      "a^b",
      "hotel (jena)",
      "a=b",
      "{jena}",
      "a;b",
      "a~b",
      "a`b",
      "<jena>",
      "was?",
      "a\\b",
      "a|b",
      "a\u2015b",
      "tab\there",
    ]) {
      expect(adsAcceptsKeyword(keyword), keyword).toBe(false);
    }
  });

  it("refuses 4-byte characters and the fullwidth block, keeps umlauts and accents", () => {
    expect(adsAcceptsKeyword("hochzeit \u{1F492}")).toBe(false);
    expect(adsAcceptsKeyword("\u{20BB7} kanji")).toBe(false);
    expect(adsAcceptsKeyword("lone \ud800 surrogate")).toBe(false);
    expect(adsAcceptsKeyword("jena \uff5b")).toBe(false);
    expect(adsAcceptsKeyword("jena \ufffd")).toBe(false);
    expect(adsAcceptsKeyword("hochzeitstorte für 50 gäste")).toBe(true);
    expect(adsAcceptsKeyword("café crème")).toBe(true);
    expect(adsAcceptsKeyword("c++ guide")).toBe(true);
  });

  it("counts the length rules for the overview without the character rules", () => {
    expect(keywordWithinLimits("hotel, jena")).toBe(true);
    expect(keywordWithinLimits("x".repeat(81))).toBe(false);
    expect(keywordWithinLimits("a b c d e f g h i j k")).toBe(false);
  });
});
