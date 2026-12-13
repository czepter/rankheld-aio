import { describe, expect, it } from "vitest";

import { explainBrandQuery } from "./brand-rule-explain";
import type { BrandRuleDto } from "../../shared/types/gsc-brand";

const terms = ["Beispiel-Studio", "beispiel"];
const rules: BrandRuleDto[] = [
  { effect: "brand", mode: "contains", term: "anna weber" },
  { effect: "brand", mode: "exact", term: "bsp jena" },
  { effect: "not_brand", mode: "contains", term: "foto beispiel" },
];

describe("explainBrandQuery", () => {
  it("names the brand name before a variant", () => {
    expect(
      explainBrandQuery("beispiel-studio jena", terms, rules).brand,
    ).toEqual({ kind: "name", term: "Beispiel-Studio" });
  });

  it("names the variant when only it matches", () => {
    expect(explainBrandQuery("beispiel preise", terms, rules)).toMatchObject({
      segment: "brand",
      brand: { kind: "variant", term: "beispiel" },
      exception: null,
    });
  });

  it("numbers rules as listed", () => {
    expect(explainBrandQuery("bsp jena", terms, rules).brand).toEqual({
      kind: "rule",
      term: "bsp jena",
      number: 2,
    });
    expect(explainBrandQuery("bsp jena preise", terms, rules).brand).toBeNull();
  });

  it("lets a „Nicht-Marke“ rule win", () => {
    expect(
      explainBrandQuery("bewerbungsfoto beispiel", terms, rules),
    ).toMatchObject({
      segment: "non_brand",
      brand: { kind: "variant", term: "beispiel" },
      exception: { number: 3, term: "foto beispiel" },
    });
  });

  it("ignores a row that has no term yet", () => {
    expect(
      explainBrandQuery(
        "fotograf jena",
        [],
        [{ effect: "brand", mode: "contains", term: "" }],
      ),
    ).toEqual({ segment: "non_brand", brand: null, exception: null });
  });
});
