import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

// "Meine Maßnahmen" owns measures.list and nav.recommendations.mine.

const SOURCES = [
  "app/components/app/MeasureList.vue",
  "app/components/app/MeasureTiles.vue",
  "app/components/app/MeasureFilters.vue",
  "app/components/app/MeasureDone.vue",
  "app/components/app/MeasurePanel.vue",
  "app/pages/project/[project]/measures.vue",
  "app/utils/measure-detail.ts",
  "app/utils/measure-tiles.ts",
].map((path) => readFileSync(path, "utf8"));

/** The history of the detail picks its text by the entry's key. */
const DYNAMIC = [
  "detail.created",
  "detail.createdFromComparison",
  "detail.suggested",
  "detail.done",
];

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

const lookup = (locale: unknown, key: string) =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown>)?.[part],
      locale,
    );

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();

const keys = flatten(de.measures.list);

describe("measures.list i18n namespace", () => {
  it("has the same keys in de and en", () => {
    expect(flatten(en.measures.list).sort()).toEqual([...keys].sort());
  });

  it("uses the same {placeholders} in both languages and leaves no text empty", () => {
    for (const key of keys) {
      const german = lookup(de.measures.list, key) as string;
      const english = lookup(en.measures.list, key) as string;
      expect(german.trim(), key).not.toBe("");
      expect(english.trim(), key).not.toBe("");
      expect(placeholders(english), key).toEqual(placeholders(german));
    }
  });

  it("defines every key the page uses and uses every key it defines", () => {
    const source = SOURCES.join("\n");
    const used = new Set(
      [...source.matchAll(/measures\.list\.([A-Za-z.]*[A-Za-z])/g)].map(
        (match) => match[1] as string,
      ),
    );
    /* "detail" alone is the start of a key built at run time. */
    for (const key of used) {
      if (!keys.some((known) => known.startsWith(`${key}.`))) {
        expect(keys, key).toContain(key);
      }
    }
    for (const key of keys) {
      expect(used.has(key) || DYNAMIC.includes(key), key).toBe(true);
    }
  });

  it("names the nav item in both languages", () => {
    expect(de.nav.recommendations.mine).toBe("Meine Maßnahmen");
    expect(en.nav.recommendations.mine).toBe("My actions");
  });

  it("never writes the word Beleg", () => {
    expect(JSON.stringify(de.measures.list)).not.toContain("Beleg");
  });
});
