import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

describe("measureMode i18n namespace", () => {
  const deTexts = new Map(flatten(de.measureMode));
  const enTexts = new Map(flatten(en.measureMode));

  it("exists in de and en with the same keys", () => {
    expect([...deTexts.keys()].sort()).toEqual([...enTexts.keys()].sort());
  });

  it("uses the same placeholders in both languages", () => {
    for (const [key, text] of deTexts) {
      expect(placeholders(text), key).toEqual(placeholders(enTexts.get(key)!));
    }
  });

  it("keeps the mode names the same in both languages", () => {
    expect(de.measureMode.labels).toEqual(en.measureMode.labels);
  });

  it("takes the chain numbers as placeholders, not as fixed text", () => {
    expect(placeholders(deTexts.get("help.be_sure")!)).toEqual([
      "gapMinutes",
      "maxHours",
    ]);
  });

  it("never uses the word Lesung", () => {
    for (const text of deTexts.values()) {
      expect(text).not.toMatch(/Lesung/);
    }
  });
});
