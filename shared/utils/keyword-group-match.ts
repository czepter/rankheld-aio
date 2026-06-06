/**
 * Pure keyword-group match engine.
 *
 * Defines how a search query becomes a member of a keyword group. A group is a
 * set of rules; a query belongs to the group if it matches ANY rule (OR). The
 * `exact` mode doubles as "manually link this keyword to the group".
 *
 * This module is shared so the SAME predicate runs on the server (resolving
 * group membership for aggregation) and on the client (inline group-by toggle,
 * live "≈ N Treffer" preview) — guaranteeing badge counts match detail sums.
 *
 * Matching runs against pre-normalized strings (see normalizeProjectKeywordQuery)
 * and NEVER touches the GSC hypertables. Callers match against the small
 * `keywordQueries` set, then aggregate the matched query strings.
 */
import { normalizeProjectKeywordQuery } from "./keyword-query-normalize";

export const KEYWORD_GROUP_RULE_MODES = [
  "contains",
  "starts_with",
  "ends_with",
  "exact",
] as const;

export type KeywordGroupRuleMode = (typeof KEYWORD_GROUP_RULE_MODES)[number];

export function isKeywordGroupRuleMode(
  value: unknown,
): value is KeywordGroupRuleMode {
  return (
    typeof value === "string" &&
    (KEYWORD_GROUP_RULE_MODES as readonly string[]).includes(value)
  );
}

/** A rule as consumed by the matcher: the term is already normalized. */
export type KeywordGroupRule = {
  mode: KeywordGroupRuleMode;
  normalizedTerm: string;
};

/**
 * Upper bound on how many queries a single group resolves to before the result
 * is truncated. Keeps the downstream `query IN (...)` aggregation bounded so a
 * pathological rule (e.g. `contains "e"`) cannot trigger a wide hypertable scan.
 */
export const KEYWORD_GROUP_MATCH_CAP = 2000;

/** Build a matcher rule from raw user input (normalizes the term once). */
export function buildKeywordGroupRule(
  mode: KeywordGroupRuleMode,
  term: string,
): KeywordGroupRule {
  return { mode, normalizedTerm: normalizeProjectKeywordQuery(term) };
}

/** True if a single (pre-normalized) query satisfies a single rule. */
export function queryMatchesRule(
  normalizedQuery: string,
  rule: KeywordGroupRule,
): boolean {
  const term = rule.normalizedTerm;
  // An empty term must never match everything — treat it as "matches nothing".
  if (!term) return false;

  switch (rule.mode) {
    case "contains":
      return normalizedQuery.includes(term);
    case "starts_with":
      return normalizedQuery.startsWith(term);
    case "ends_with":
      return normalizedQuery.endsWith(term);
    case "exact":
      return normalizedQuery === term;
    default:
      return false;
  }
}

/** True if a query satisfies ANY rule (OR membership). No rules → no match. */
export function queryMatchesRules(
  normalizedQuery: string,
  rules: readonly KeywordGroupRule[],
): boolean {
  for (const rule of rules) {
    if (queryMatchesRule(normalizedQuery, rule)) return true;
  }
  return false;
}

/**
 * Filter a list of normalized queries down to the ones matching the rules,
 * stopping once `cap` matches are collected. `capped` is true iff strictly more
 * than `cap` queries would have matched.
 */
export function filterQueriesByRules<T extends { normalizedQuery: string }>(
  queries: readonly T[],
  rules: readonly KeywordGroupRule[],
  cap: number = KEYWORD_GROUP_MATCH_CAP,
): { matched: T[]; capped: boolean } {
  const matched: T[] = [];
  if (rules.length === 0) return { matched, capped: false };

  for (const query of queries) {
    if (!queryMatchesRules(query.normalizedQuery, rules)) continue;
    if (matched.length >= cap) {
      return { matched, capped: true };
    }
    matched.push(query);
  }

  return { matched, capped: false };
}
