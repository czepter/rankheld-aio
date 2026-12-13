import { describe, expect, it } from "vitest";

import {
  canonicalBrandSpec,
  classifyBrand,
  isBrandSpecEmpty,
  normalizeBrandTerm,
} from "../brand-match";
import { BRAND_MATCH_CASES } from "../__fixtures__/brand-match-cases";

describe("classifyBrand", () => {
  for (const testCase of BRAND_MATCH_CASES) {
    it(testCase.name, () => {
      const spec = canonicalBrandSpec(testCase.spec);
      expect(classifyBrand(testCase.query, spec)).toBe(testCase.expected);
    });
  }

  it("the example of the story: brand Apple, not_brand 'apple pie'", () => {
    const spec = canonicalBrandSpec({
      terms: ["Apple"],
      rules: [{ effect: "not_brand", mode: "contains", term: "apple pie" }],
    });
    expect(classifyBrand("apple store", spec)).toBe("brand");
    expect(classifyBrand("apple pie rezept", spec)).toBe("non_brand");
  });
});

describe("canonicalBrandSpec", () => {
  it("normalises, drops empties and duplicates and sorts", () => {
    const spec = canonicalBrandSpec({
      terms: ["  Zeta ", "alpha", "ALPHA", "  "],
      rules: [
        { effect: "brand", mode: "exact", term: " Foo  Bar " },
        { effect: "brand", mode: "exact", term: "foo bar" },
        { effect: "not_brand", mode: "contains", term: "x y" },
        { effect: "brand", mode: "contains", term: "" },
      ],
    });
    expect(spec.terms).toEqual(["alpha", "zeta"]);
    expect(spec.rules).toEqual([
      { effect: "brand", mode: "exact", term: "foo bar" },
      { effect: "not_brand", mode: "contains", term: "x y" },
    ]);
  });

  it("is the same for the same meaning, whatever the input order", () => {
    const a = canonicalBrandSpec({
      terms: ["b", "a"],
      rules: [
        { effect: "brand", mode: "exact", term: "q" },
        { effect: "not_brand", mode: "exact", term: "r" },
      ],
    });
    const b = canonicalBrandSpec({
      terms: ["A", "B"],
      rules: [
        { effect: "not_brand", mode: "exact", term: "r" },
        { effect: "brand", mode: "exact", term: "Q" },
      ],
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("isBrandSpecEmpty", () => {
  it("is empty without terms and brand rules", () => {
    expect(isBrandSpecEmpty({ terms: [], rules: [] })).toBe(true);
    expect(
      isBrandSpecEmpty({
        terms: [],
        rules: [{ effect: "not_brand", mode: "exact", term: "x" }],
      }),
    ).toBe(true);
  });

  it("is not empty with a term or a brand rule", () => {
    expect(isBrandSpecEmpty({ terms: ["a"], rules: [] })).toBe(false);
    expect(
      isBrandSpecEmpty({
        terms: [],
        rules: [{ effect: "brand", mode: "exact", term: "x" }],
      }),
    ).toBe(false);
  });
});

describe("normalizeBrandTerm", () => {
  it("matches the query normalisation", () => {
    expect(normalizeBrandTerm("  Müller   GmbH ")).toBe("müller gmbh");
  });
});
