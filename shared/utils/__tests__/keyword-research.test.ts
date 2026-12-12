import { describe, expect, it } from "vitest";

import {
  filterRows,
  keywordResearchTable,
  sortRows,
} from "../../exports/keyword-research";
import type { KeywordResearchRow } from "../../types/keyword-research";
import {
  groupVariants,
  mergeResearchRows,
  parseSeeds,
  providerSeed,
  variantKey,
  wildcardLiteralWords,
  wildcardMatcher,
} from "../keyword-research";
import { serializeCsv } from "../table-export";

function row(
  keyword: string,
  patch: Partial<KeywordResearchRow> = {},
): KeywordResearchRow {
  return {
    keyword,
    normalizedKeyword: keyword.toLowerCase(),
    volume: 100,
    cpc: 1,
    competition: 0.5,
    difficulty: 40,
    intent: "informational",
    monthlySearches: null,
    clickstream: false,
    isTracked: false,
    isSaved: false,
    ...patch,
  };
}

describe("parseSeeds", () => {
  it("refuses control characters in a seed with 400 (N10)", () => {
    for (const bad of ["a\u0000b", "a\u001bb", "a\u0085b", "\u007f"]) {
      expect(parseSeeds(bad)).toMatchObject({ ok: false, status: 400, code: "invalid_seeds" });
    }
    // Tabs and line breaks are separators or spaces, not errors.
    expect(parseSeeds("a\tb")).toEqual({ ok: true, seeds: ["a b"] });
  });

  it("splits lines and commas, trims, normalises and removes duplicates", () => {
    const parsed = parseSeeds("  Hochzeit Deko, hochzeit  deko\nTorte \n\n");
    expect(parsed).toEqual({ ok: true, seeds: ["hochzeit deko", "torte"] });
  });

  it("takes an array too", () => {
    expect(parseSeeds(["A", "b"])).toEqual({ ok: true, seeds: ["a", "b"] });
  });

  it("refuses a sixth seed instead of cutting it", () => {
    const parsed = parseSeeds("a\nb\nc\nd\ne\nf");
    expect(parsed).toMatchObject({ ok: false, status: 400, code: "too_many_seeds" });
  });

  it("accepts five", () => {
    expect(parseSeeds("a\nb\nc\nd\ne")).toMatchObject({ ok: true });
  });

  it("refuses a seed over 200 characters", () => {
    expect(parseSeeds("x".repeat(201))).toMatchObject({
      ok: false,
      status: 400,
      code: "seed_too_long",
    });
    expect(parseSeeds("x".repeat(200))).toMatchObject({ ok: true });
  });

  it("refuses nothing at all", () => {
    expect(parseSeeds("  \n , ")).toMatchObject({ ok: false, status: 400 });
    expect(parseSeeds(42)).toMatchObject({ ok: false, status: 400 });
  });

  it("refuses a wildcard without a literal word, in English", () => {
    for (const seed of ["*", "* *", " * ", "**"]) {
      expect(parseSeeds(seed)).toEqual({
        ok: false,
        status: 400,
        code: "wildcard_needs_word",
        message: "A wildcard seed needs at least one fixed word",
      });
    }
  });

  it("accepts a wildcard with a literal word and spaces its star", () => {
    expect(parseSeeds("best*for dogs")).toEqual({
      ok: true,
      seeds: ["best * for dogs"],
    });
  });
});

describe("wildcards", () => {
  it("uses the literal words as the provider seed", () => {
    expect(wildcardLiteralWords("best * for dogs")).toEqual(["best", "for", "dogs"]);
    expect(providerSeed("best * for dogs")).toBe("best for dogs");
    expect(providerSeed("plain seed")).toBe("plain seed");
  });

  it("lets each star stand for one or more words, over the whole keyword", () => {
    const matches = wildcardMatcher("best * for dogs");
    expect(matches("best food for dogs")).toBe(true);
    expect(matches("Best dry food for dogs")).toBe(true);
    expect(matches("best for dogs")).toBe(false);
    expect(matches("the best food for dogs")).toBe(false);
    expect(matches("best food for dogs today")).toBe(false);
  });

  it("treats regex characters in words as text", () => {
    const matches = wildcardMatcher("c++ * guide");
    expect(matches("c++ beginner guide")).toBe(true);
    expect(matches("cc beginner guide")).toBe(false);
  });

  it("matches in time bounded by the words, not by backtracking", () => {
    // A regex of this shape takes exponential time on the failing input.
    const matches = wildcardMatcher(`${"* a ".repeat(40)}b`);
    const keyword = `${"a ".repeat(70)}c`;
    const started = Date.now();
    expect(matches(keyword)).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
    expect(matches(`${"a ".repeat(40)}b`.replace(/^a /, "x a "))).toBe(false);
  });

  it("makes two adjacent stars need two words", () => {
    const matches = wildcardMatcher("a * * b");
    expect(matches("a x y b")).toBe(true);
    expect(matches("a x b")).toBe(false);
  });
});

describe("mergeResearchRows", () => {
  it("lets the first source win and leaves the seed out", () => {
    const a = [row("Seed"), row("one", { volume: 1 }), row("two")];
    const b = [row("one", { volume: 999 }), row("three")];
    const merged = mergeResearchRows([a, b], "SEED");
    expect(merged.map((r) => r.keyword)).toEqual(["one", "two", "three"]);
    expect(merged[0]!.volume).toBe(1);
  });
});

describe("groupVariants", () => {
  it("keys on lower-case words without punctuation, sorted", () => {
    expect(variantKey("Best Dog-Food!")).toBe("best dog food");
    expect(variantKey("food dog best")).toBe("best dog food");
  });

  it("shows the row with the highest volume and carries the others", () => {
    const grouped = groupVariants([
      row("dog food best", { volume: 10 }),
      row("cat toys", { volume: 5 }),
      row("best dog food", { volume: 300 }),
      row("best, dog food", { volume: null }),
    ]);
    expect(grouped.map((r) => r.keyword)).toEqual(["best dog food", "cat toys"]);
    expect(grouped[0]!.variants?.map((r) => r.keyword)).toEqual([
      "dog food best",
      "best, dog food",
    ]);
    expect(grouped[1]!.variants).toBeUndefined();
  });

  it("leaves rows without a twin alone", () => {
    const rows = [row("a"), row("b")];
    expect(groupVariants(rows)).toEqual(rows);
  });
});

describe("filterRows and sortRows", () => {
  const rows = [
    row("alpha shoes", { volume: 1000, cpc: 2, difficulty: 10, intent: "commercial" }),
    row("beta shoes", { volume: 0, cpc: 0, difficulty: 90, intent: "informational" }),
    row("gamma boots", { volume: null, cpc: null, difficulty: null, intent: null }),
  ];

  it("matches contains and does-not-contain, comma separated", () => {
    expect(filterRows(rows, { q: "shoes" }).map((r) => r.keyword)).toEqual([
      "alpha shoes",
      "beta shoes",
    ]);
    expect(filterRows(rows, { q: "shoes", exclude: "alpha, boots" })).toHaveLength(1);
    expect(filterRows(rows, { q: "alpha, shoes" })).toHaveLength(1);
  });

  it("keeps a real 0 in a range and drops missing values", () => {
    expect(filterRows(rows, { volumeMin: 0 }).map((r) => r.keyword)).toEqual([
      "alpha shoes",
      "beta shoes",
    ]);
    expect(filterRows(rows, { volumeMax: 10 }).map((r) => r.keyword)).toEqual([
      "beta shoes",
    ]);
    expect(filterRows(rows, { difficultyMin: 5, difficultyMax: 50 })).toHaveLength(1);
  });

  it("filters by intent, never matching a row without one", () => {
    expect(filterRows(rows, { intent: ["commercial"] })).toHaveLength(1);
    expect(filterRows(rows, { intent: [] })).toHaveLength(3);
  });

  it("sorts missing values last in both directions", () => {
    expect(sortRows(rows, "volume", "desc").map((r) => r.keyword)).toEqual([
      "alpha shoes",
      "beta shoes",
      "gamma boots",
    ]);
    expect(sortRows(rows, "volume", "asc").map((r) => r.keyword)).toEqual([
      "beta shoes",
      "alpha shoes",
      "gamma boots",
    ]);
  });
});

describe("keywordResearchTable", () => {
  it("exports an empty field for a missing metric and 0 for a real zero", () => {
    const csv = serializeCsv(
      keywordResearchTable.columns,
      [
        row("zero", { volume: 0, difficulty: null }),
        row("missing", { volume: null, cpc: null, intent: null }),
      ],
      (key) => key,
    );
    const lines = csv.replace("﻿", "").trim().split("\r\n");
    expect(lines[0]).toBe(
      "exports.columns.keyword,exports.columns.volume,exports.columns.cpc,exports.columns.competition,exports.columns.difficulty,exports.columns.intent",
    );
    expect(lines[1]).toBe("zero,0,1,0.5,,informational");
    expect(lines[2]).toBe("missing,,,0.5,40,");
  });
});
