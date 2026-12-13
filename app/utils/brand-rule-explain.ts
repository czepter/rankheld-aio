/* Why a query counts as brand or not, named by the entry that decides it. */
import {
  canonicalBrandSpec,
  classifyBrand,
  matchesBrandException,
} from "~~/shared/utils/brand-match";
import type { BrandRuleDto } from "~~/shared/types/gsc-brand";

export type BrandMatcher =
  | { kind: "name" | "variant"; term: string }
  | { kind: "rule"; term: string; number: number };

export type BrandExplanation = {
  segment: "brand" | "non_brand";
  /** The first entry that makes the query a brand query. */
  brand: BrandMatcher | null;
  /** The „Nicht-Marke“ rule that overrides it. */
  exception: Extract<BrandMatcher, { kind: "rule" }> | null;
};

/* Each entry is asked alone, so the shared matcher stays the only judge. */
const alone = (rule: BrandRuleDto) =>
  canonicalBrandSpec({ terms: [], rules: [rule] });

/** `terms` starts with the brand name; `rules` are numbered as listed. */
export function explainBrandQuery(
  query: string,
  terms: readonly string[],
  rules: readonly BrandRuleDto[],
): BrandExplanation {
  const numbered = rules.map((rule, index) => ({ rule, number: index + 1 }));
  const asMatcher = (entry: (typeof numbered)[number]) => ({
    kind: "rule" as const,
    term: entry.rule.term,
    number: entry.number,
  });

  const excepted = numbered.find(
    ({ rule }) =>
      rule.effect === "not_brand" && matchesBrandException(query, alone(rule)),
  );
  const index = terms.findIndex(
    (term) =>
      classifyBrand(query, canonicalBrandSpec({ terms: [term], rules: [] })) ===
      "brand",
  );
  const ruled = numbered.find(
    ({ rule }) =>
      rule.effect === "brand" && classifyBrand(query, alone(rule)) === "brand",
  );

  const brand: BrandMatcher | null =
    index > -1
      ? { kind: index === 0 ? "name" : "variant", term: terms[index]! }
      : ruled
        ? asMatcher(ruled)
        : null;
  const exception = excepted ? asMatcher(excepted) : null;

  return {
    segment: brand && !exception ? "brand" : "non_brand",
    brand,
    exception,
  };
}
