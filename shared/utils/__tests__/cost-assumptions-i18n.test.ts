import { describe, expect, it } from "vitest";

import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";

/** The `cost.assumptions` keys keyword research puts on its estimates. */
const KEYWORD_RESEARCH_KEYS = [
  "cached",
  "labsRows",
  "clickstream",
  "priceUnverified",
  "relatedMayFollow",
  "localVolume",
  "adsTask",
  "retryBlocked",
];

describe("cost.assumptions labels", () => {
  it("has an English and a German text for every key keyword research uses", () => {
    for (const locale of [en, de]) {
      const labels = (locale as unknown as {
        cost: { assumptions: Record<string, string> };
      }).cost.assumptions;
      for (const key of KEYWORD_RESEARCH_KEYS) {
        expect(labels[key], key).toEqual(expect.any(String));
        expect(labels[key]!.length, key).toBeGreaterThan(0);
      }
    }
  });

  it("uses the same parameters in both languages", () => {
    const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const enLabels = (en as unknown as { cost: { assumptions: Record<string, string> } }).cost.assumptions;
    const deLabels = (de as unknown as { cost: { assumptions: Record<string, string> } }).cost.assumptions;
    for (const key of KEYWORD_RESEARCH_KEYS) {
      expect(params(deLabels[key]!), key).toEqual(params(enLabels[key]!));
    }
  });
});
