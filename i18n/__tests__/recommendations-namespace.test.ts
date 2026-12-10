import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

const at = (locale: unknown, key: string) =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown>)[part],
      locale,
    );

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();

const RULES = [
  "fix-http-errors",
  "fix-noindex-with-traffic",
  "fix-canonical-elsewhere",
  "fix-left-top-10",
  "fix-audit-critical",
  "tidy-sitemap-missing",
  "tidy-queries-without-target",
  "tidy-untracked-top-queries",
];
const STEPS = [
  "track-top-query",
  "shorten-title",
  "write-meta-description",
  "query-in-title",
  "more-internal-links",
  "expand-content",
  "add-alt-texts",
  "fix-lcp",
  "fix-inp",
  "fix-cls",
];

describe("recommendations i18n namespace", () => {
  it("has the same keys in de and en", () => {
    expect(flatten(de.recommendations).sort()).toEqual(
      flatten(en.recommendations).sort(),
    );
  });

  it("uses the same {placeholders} in both languages for every key", () => {
    for (const key of flatten(de.recommendations)) {
      expect(placeholders(at(en.recommendations, key) as string), key).toEqual(
        placeholders(at(de.recommendations, key) as string),
      );
    }
  });

  it("leaves no text empty", () => {
    for (const locale of [de.recommendations, en.recommendations]) {
      for (const key of flatten(locale)) {
        const text = at(locale, key);
        expect(typeof text === "string" && text !== "", key).toBe(true);
      }
    }
  });

  it("has texts for every rule key", () => {
    for (const locale of [de.recommendations, en.recommendations]) {
      const rules = locale.rules as unknown as Record<
        string,
        Record<string, unknown>
      >;
      for (const key of RULES) {
        for (const part of [
          "title.one",
          "title.other",
          "sentence",
          "unit.one",
          "unit.other",
          "action",
        ]) {
          expect(at(rules[key], part), `${key}.${part}`).toBeTypeOf("string");
        }
      }
    }
  });

  it("has title, detail, problem and name for every step key", () => {
    for (const locale of [de.recommendations, en.recommendations]) {
      const steps = locale.steps as unknown as Record<
        string,
        Record<string, unknown>
      >;
      for (const key of STEPS) {
        for (const part of ["title", "detail", "problem", "name"]) {
          expect(steps[key]?.[part], `${key}.${part}`).toBeTypeOf("string");
        }
      }
    }
  });

  it("has a text for every verdict, basis and next check", () => {
    for (const locale of [de.recommendations, en.recommendations]) {
      const effect = locale.effect as { verdict: Record<string, string> };
      for (const verdict of ["worked", "worse", "none"]) {
        expect(effect.verdict[verdict]).toBeTypeOf("string");
      }
      for (const basis of ["reach", "snippet"]) {
        expect((locale.basis as Record<string, string>)[basis]).toBeTypeOf(
          "string",
        );
      }
      for (const kind of ["audit", "lighthouse", "serp", "now"]) {
        const next = locale.nextCheck as Record<string, string>;
        expect(next[kind]).toBeTypeOf("string");
        expect(next[`${kind}Dated`]).toBeTypeOf("string");
      }
    }
  });

  it("never names a third-party product or keyboard shortcut", () => {
    const all = [de.recommendations, en.recommendations]
      .flatMap((locale) => flatten(locale).map((key) => at(locale, key)))
      .join("\n");

    expect(all).not.toMatch(/Squarespace|Ahrefs|Semrush|Esc /);
  });
});
