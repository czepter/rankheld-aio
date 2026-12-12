import { normalizeProjectKeywordQuery } from "./keyword-query-normalize";

/**
 * Brand classification of Search Console queries (RANKH-62).
 *
 * One pure function decides whether a query is a brand query. The SQL twin in
 * `buildBrandPredicate` (server/repositories/gsc-daily-query.repo.ts) mirrors
 * it statement by statement; `shared/utils/__fixtures__/brand-match-cases.ts` is
 * the one case table both implementations run against.
 *
 * Rules, in order:
 *  - the query is normalised with `normalizeProjectKeywordQuery`;
 *  - a `not_brand` rule that matches wins over everything ("apple pie" for the
 *    brand "apple");
 *  - a context term (brand name or variant) or a `brand` rule that matches
 *    makes the query a brand query;
 *  - everything else is not a brand query.
 */

export type BrandRuleEffect = "brand" | "not_brand";
export type BrandRuleMode = "contains" | "exact" | "starts_with";

export const BRAND_RULE_EFFECTS: readonly BrandRuleEffect[] = [
  "brand",
  "not_brand",
];
export const BRAND_RULE_MODES: readonly BrandRuleMode[] = [
  "contains",
  "exact",
  "starts_with",
];

/** Limits from the spec: 50 rules per project, 120 characters per term. */
export const MAX_BRAND_RULES = 50;
export const MAX_BRAND_TERM_LENGTH = 120;
/** A term shorter than this (spaces ignored) matches only as a whole word. */
export const SHORT_BRAND_TERM_LENGTH = 3;

export type BrandRule = {
  effect: BrandRuleEffect;
  mode: BrandRuleMode;
  /** Already normalised, see `normalizeBrandTerm`. */
  term: string;
};

/**
 * Everything the matcher needs: the context terms (brand name and variants,
 * `getBrandTerms`) and the editable extra rules. Both normalised.
 */
export type BrandMatchSpec = {
  terms: string[];
  rules: BrandRule[];
};

export type BrandSegment = "brand" | "non_brand";

export function normalizeBrandTerm(term: string): string {
  return normalizeProjectKeywordQuery(term);
}

export function compactBrandText(text: string): string {
  return text.replace(/ /g, "");
}

/**
 * Canonical form: terms and rules normalised, empty and duplicate entries
 * dropped, sorted. Two specs that mean the same produce the same JSON, which
 * is what `rules_hash` is computed from.
 */
export function canonicalBrandSpec(input: {
  terms: readonly string[];
  rules: readonly BrandRule[];
}): BrandMatchSpec {
  const terms = [
    ...new Set(
      input.terms.map(normalizeBrandTerm).filter((term) => term.length > 0),
    ),
  ].sort();

  const seen = new Set<string>();
  const rules: BrandRule[] = [];
  for (const rule of input.rules) {
    const term = normalizeBrandTerm(rule.term);
    if (term.length === 0) continue;
    const key = `${rule.effect}\u0000${rule.mode}\u0000${term}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push({ effect: rule.effect, mode: rule.mode, term });
  }
  rules.sort((a, b) =>
    `${a.effect}\u0000${a.mode}\u0000${a.term}`.localeCompare(
      `${b.effect}\u0000${b.mode}\u0000${b.term}`,
    ),
  );

  return { terms, rules };
}

export function isBrandSpecEmpty(spec: BrandMatchSpec): boolean {
  return (
    spec.terms.length === 0 &&
    !spec.rules.some((rule) => rule.effect === "brand")
  );
}

/** True when `term` is too short to match as a substring. */
export function isShortBrandTerm(term: string): boolean {
  return compactBrandText(term).length < SHORT_BRAND_TERM_LENGTH;
}

/**
 * Substring match with the two spellings of the spec: as written, and with all
 * spaces removed on both sides ("müller gmbh" matches "müllergmbh shop").
 * Short terms match only as a whole word.
 */
function containsTerm(query: string, term: string): boolean {
  if (isShortBrandTerm(term)) {
    return ` ${query} `.includes(` ${term} `);
  }
  return (
    query.includes(term) ||
    compactBrandText(query).includes(compactBrandText(term))
  );
}

function matchesRule(query: string, rule: BrandRule): boolean {
  switch (rule.mode) {
    case "contains":
      return containsTerm(query, rule.term);
    case "exact":
      return query === rule.term;
    case "starts_with":
      return query.startsWith(rule.term);
  }
}

/** True when a `not_brand` rule matches. `spec` must be canonical. */
export function matchesBrandException(
  query: string,
  spec: BrandMatchSpec,
): boolean {
  const normalized = normalizeProjectKeywordQuery(query);
  return spec.rules.some(
    (rule) => rule.effect === "not_brand" && matchesRule(normalized, rule),
  );
}

/** `spec` must be canonical (`canonicalBrandSpec`). */
export function classifyBrand(
  query: string,
  spec: BrandMatchSpec,
): BrandSegment {
  if (matchesBrandException(query, spec)) return "non_brand";
  const normalized = normalizeProjectKeywordQuery(query);

  if (spec.terms.some((term) => containsTerm(normalized, term))) {
    return "brand";
  }
  if (
    spec.rules.some(
      (rule) => rule.effect === "brand" && matchesRule(normalized, rule),
    )
  ) {
    return "brand";
  }
  return "non_brand";
}
