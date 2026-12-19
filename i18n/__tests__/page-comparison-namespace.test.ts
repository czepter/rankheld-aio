import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

const german = flatten(de.pageComparison);
const english = flatten(en.pageComparison);

/* Messages that state an error or a fact may end in a full stop. */
const SENTENCE_KEYS =
  /^(blocked|pageFailed|failed|pickerErrors\..+|agent\.(context|contextScore|contextTables|termsLegend))$/;

describe("pageComparison locale keys", () => {
  it("keeps de and en in step", () => {
    expect(german.map(([key]) => key).sort()).toEqual(
      english.map(([key]) => key).sort(),
    );
  });

  it("has no empty text", () => {
    for (const [key, value] of [...german, ...english]) {
      expect(value.trim(), key).not.toBe("");
    }
  });

  it("uses no spaced dash, markup or emoji", () => {
    for (const [key, value] of [...german, ...english]) {
      expect(value, key).not.toMatch(/ [–—] /);
      expect(value, key).not.toMatch(/[<>]/);
      expect(value, key).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("ends on a full stop only where it states an error", () => {
    for (const [key, value] of [...german, ...english]) {
      if (SENTENCE_KEYS.test(key)) continue;
      expect(value, key).not.toMatch(/\.$/);
    }
  });

  it("names the same placeholders in both languages", () => {
    const placeholders = (text: string) =>
      [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
    const byKey = new Map(english);
    for (const [key, value] of german) {
      expect(placeholders(byKey.get(key) ?? ""), key).toEqual(
        placeholders(value),
      );
    }
  });
});
