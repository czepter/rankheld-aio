import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

describe("costEstimate i18n namespace", () => {
  it("exists in de and en with the same keys", () => {
    expect(de.costEstimate).toBeDefined();
    expect(en.costEstimate).toBeDefined();
    expect(flatten(de.costEstimate).sort()).toEqual(
      flatten(en.costEstimate).sort(),
    );
  });

  it("uses the same placeholders in both languages", () => {
    const deTexts = de.costEstimate as Record<string, string>;
    const enTexts = en.costEstimate as Record<string, string>;
    for (const key of Object.keys(deTexts)) {
      expect(placeholders(deTexts[key]!), key).toEqual(
        placeholders(enTexts[key]!),
      );
    }
  });

  // Every key an estimate can emit as `assumptions[].key` (the server builds
  // them in provider/gateway.ts, provider/calls/serp.ts, serp/cost-estimate.ts).
  const ASSUMPTION_KEYS = [
    "cached",
    "depth",
    "liveSerp",
    "monthlyForecast",
    "monthlyRise",
    "operators",
    "paaClicks",
    "retries",
    // provider/calls/keyword-research.ts and research/keyword-research-pipeline.ts
    "labsRows",
    "clickstream",
    "priceUnverified",
    "relatedMayFollow",
    "localVolume",
    "adsTask",
    // research/backlink-load-all.ts
    "backlinkBlocks",
    "retryBlocked",
    // shared/utils/serp-preview.ts and research/serp-preview.ts
    "serpPreviewReads",
    "searchOperator",
    "pending",
  ];

  it("translates every cost assumption in de and en with the same placeholders", () => {
    const deTexts = (de as { cost?: { assumptions?: Record<string, string> } })
      .cost?.assumptions;
    const enTexts = (en as { cost?: { assumptions?: Record<string, string> } })
      .cost?.assumptions;
    for (const key of ASSUMPTION_KEYS) {
      expect(deTexts?.[key], `de ${key}`).toBeTruthy();
      expect(enTexts?.[key], `en ${key}`).toBeTruthy();
      expect(placeholders(deTexts![key]!), key).toEqual(
        placeholders(enTexts![key]!),
      );
    }
    expect(Object.keys(deTexts ?? {}).sort()).toEqual(
      [...ASSUMPTION_KEYS].sort(),
    );
  });
});
