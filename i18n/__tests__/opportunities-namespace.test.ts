import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

// locale-parity.test.ts only guards serp.competitors*, so a new namespace is
// unprotected until it has its own check.

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();

describe("opportunities i18n namespace", () => {
  it("has the same keys in de and en", () => {
    expect(de.opportunities).toBeDefined();
    expect(en.opportunities).toBeDefined();
    expect(flatten(de.opportunities).sort()).toEqual(
      flatten(en.opportunities).sort(),
    );
  });

  it("uses the same {placeholders} in both languages for every key", () => {
    const entries = (locale: unknown) =>
      Object.fromEntries(
        flatten(locale).map((key) => [
          key,
          key
            .split(".")
            .reduce<unknown>(
              (node, part) => (node as Record<string, unknown>)[part],
              locale,
            ),
        ]),
      ) as Record<string, string>;
    const germanTexts = entries(de.opportunities);
    const englishTexts = entries(en.opportunities);

    for (const key of Object.keys(germanTexts)) {
      expect(placeholders(englishTexts[key] ?? ""), key).toEqual(
        placeholders(germanTexts[key] ?? ""),
      );
    }
  });

  it("leaves no text empty", () => {
    for (const locale of [de.opportunities, en.opportunities]) {
      const texts = flatten(locale).map((key) =>
        key
          .split(".")
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)[part],
            locale,
          ),
      );
      expect(
        texts.every((text) => typeof text === "string" && text !== ""),
      ).toBe(true);
    }
  });
});
