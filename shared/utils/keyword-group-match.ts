/**
 * Pure keyword-group match engine.
 *
 * Defines how a search query becomes a member of a keyword group. A group is a
 * tree of rules (AND/OR with optional NOT) in which leaves are string-match
 * predicates.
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
import {
  isUnassignedKeywordNormalizedQuery,
  isUnassignedKeywordQuery,
} from "./project-unassigned-keyword";

export const KEYWORD_GROUP_RULE_MODES = [
  "contains",
  "starts_with",
  "ends_with",
  "exact",
] as const;

export const KEYWORD_GROUP_RULE_TREE_OPERATORS = ["and", "or"] as const;
export const KEYWORD_GROUP_EXPRESSION_MODE = "expr" as const;

export type KeywordGroupRuleMode = (typeof KEYWORD_GROUP_RULE_MODES)[number];
export type KeywordGroupRuleTreeOperator =
  (typeof KEYWORD_GROUP_RULE_TREE_OPERATORS)[number];

type StoredKeywordGroupRule = {
  mode: string;
  term: string;
  normalizedTerm: string;
};

export function isKeywordGroupRuleMode(
  value: unknown,
): value is KeywordGroupRuleMode {
  return (
    typeof value === "string" &&
    (KEYWORD_GROUP_RULE_MODES as readonly string[]).includes(value)
  );
}

export function isKeywordGroupRuleTreeOperator(
  value: unknown,
): value is KeywordGroupRuleTreeOperator {
  return (
    typeof value === "string" &&
    (KEYWORD_GROUP_RULE_TREE_OPERATORS as readonly string[]).includes(value)
  );
}

/** A rule as consumed by the matcher: the term is already normalized. */
export type KeywordGroupRule = {
  mode: KeywordGroupRuleMode;
  normalizedTerm: string;
};

export type KeywordGroupRuleTreeLeaf = {
  kind: "rule";
  mode: KeywordGroupRuleMode;
  term: string;
  normalizedTerm: string;
  not?: boolean;
};

export type KeywordGroupRuleTreeGroup = {
  kind: "group";
  operator: KeywordGroupRuleTreeOperator;
  not?: boolean;
  rules: KeywordGroupRuleTreeNode[];
};

export type KeywordGroupRuleTreeNode =
  KeywordGroupRuleTreeLeaf | KeywordGroupRuleTreeGroup;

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

function parseRuleNode(raw: unknown): KeywordGroupRuleTreeNode | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const node = raw as Record<string, unknown>;
  const explicitKind = typeof node.kind === "string" ? node.kind : undefined;

  if (explicitKind === "group") {
    const operator = node.operator;
    if (!isKeywordGroupRuleTreeOperator(operator)) return null;

    const rawChildren = Array.isArray(node.rules) ? node.rules : [];
    const rules = rawChildren
      .map((rule) => parseRuleNode(rule))
      .filter((rule): rule is KeywordGroupRuleTreeNode => rule !== null);

    if (rules.length === 0) return null;

    return {
      kind: "group",
      operator,
      not: node.not === true,
      rules,
    };
  }

  const mode = node.mode;
  if (!isKeywordGroupRuleMode(mode)) return null;

  const normalizedTerm =
    typeof node.normalizedTerm === "string"
      ? node.normalizedTerm
      : typeof node.term === "string"
        ? normalizeProjectKeywordQuery(node.term)
        : "";
  if (!normalizedTerm) return null;

  return {
    kind: "rule",
    mode,
    term: typeof node.term === "string" ? node.term : normalizedTerm,
    normalizedTerm,
    not: node.not === true,
  };
}

function parseExpressionTerm(term: string): KeywordGroupRuleTreeNode[] {
  try {
    const parsed = JSON.parse(term);
    const node = parseRuleNode(parsed);
    return node ? [node] : [];
  } catch {
    return [];
  }
}

/** Convert stored DB rows into matcher nodes. */
export function toKeywordGroupRuleNodes(
  rows: readonly StoredKeywordGroupRule[],
): KeywordGroupRuleTreeNode[] {
  const nodes: KeywordGroupRuleTreeNode[] = [];

  for (const row of rows) {
    if (isKeywordGroupRuleMode(row.mode)) {
      if (!row.normalizedTerm) continue;
      nodes.push({
        kind: "rule",
        mode: row.mode,
        term: row.term,
        normalizedTerm: row.normalizedTerm,
      });
      continue;
    }

    if (row.mode !== KEYWORD_GROUP_EXPRESSION_MODE) continue;

    nodes.push(...parseExpressionTerm(row.term));
  }

  return nodes;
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

function applyNot(negate: boolean, value: boolean): boolean {
  return negate ? !value : value;
}

/** True if a rule-tree node matches a normalized query. */
export function queryMatchesRuleNode(
  normalizedQuery: string,
  node: KeywordGroupRuleTreeNode,
): boolean {
  if (node.kind === "rule") {
    return applyNot(node.not ?? false, queryMatchesRule(normalizedQuery, node));
  }

  if (node.rules.length === 0) return false;

  const matches =
    node.operator === "and"
      ? node.rules.every((child) =>
          queryMatchesRuleNode(normalizedQuery, child),
        )
      : node.rules.some((child) =>
          queryMatchesRuleNode(normalizedQuery, child),
        );

  return applyNot(node.not ?? false, matches);
}

/** True if any top-level rule-tree node matches a normalized query. */
export function queryMatchesRuleNodes(
  normalizedQuery: string,
  nodes: readonly KeywordGroupRuleTreeNode[],
): boolean {
  for (const node of nodes) {
    if (queryMatchesRuleNode(normalizedQuery, node)) return true;
  }
  return false;
}

/**
 * Group membership of a candidate query. The "unassigned" row collects traffic
 * without a search query, so no rule matches it, negated ones included. The
 * stored row carries an internal normalized form and the query list only its
 * label, so either one identifies it.
 */
export function candidateMatchesRuleNodes(
  candidate: { query?: string; normalizedQuery: string },
  nodes: readonly KeywordGroupRuleTreeNode[],
): boolean {
  if (
    isUnassignedKeywordQuery(candidate.query ?? null) ||
    isUnassignedKeywordNormalizedQuery(candidate.normalizedQuery)
  ) {
    return false;
  }
  return queryMatchesRuleNodes(candidate.normalizedQuery, nodes);
}

/**
 * Backward-compatible helper for legacy callers: a query satisfies ANY leaf rule
 * (OR membership). No rules → no match.
 */
export function queryMatchesRules(
  normalizedQuery: string,
  rules: readonly KeywordGroupRule[],
): boolean {
  for (const rule of rules) {
    if (queryMatchesRule(normalizedQuery, rule)) return true;
  }
  return false;
}

/** Count leaf rules (for totals) in a rule tree. */
function countTreeLeafMatches(node: KeywordGroupRuleTreeNode): number {
  if (node.kind === "rule") return 1;
  return node.rules.reduce(
    (sum, child) => sum + countTreeLeafMatches(child),
    0,
  );
}

export function countRuleTreeLeaves(
  nodes: readonly KeywordGroupRuleTreeNode[],
): number {
  return nodes.reduce((sum, node) => sum + countTreeLeafMatches(node), 0);
}

function flattenTreeToMatcherRules(
  nodes: readonly KeywordGroupRuleTreeNode[],
): KeywordGroupRule[] {
  const result: KeywordGroupRule[] = [];

  for (const node of nodes) {
    if (node.kind === "rule") {
      result.push({ mode: node.mode, normalizedTerm: node.normalizedTerm });
      continue;
    }
    result.push(...flattenTreeToMatcherRules(node.rules));
  }

  return result;
}

export function flattenRuleTreeToLeafRules(
  nodes: readonly KeywordGroupRuleTreeNode[],
): KeywordGroupRule[] {
  return flattenTreeToMatcherRules(nodes);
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

/**
 * Filter a list of normalized queries down to the ones matching a tree
 * expression.
 */
export function filterQueriesByRuleNodes<
  T extends { query?: string; normalizedQuery: string },
>(
  queries: readonly T[],
  nodes: readonly KeywordGroupRuleTreeNode[],
  cap: number = KEYWORD_GROUP_MATCH_CAP,
): { matched: T[]; capped: boolean } {
  const matched: T[] = [];
  if (nodes.length === 0) return { matched, capped: false };

  for (const query of queries) {
    if (!candidateMatchesRuleNodes(query, nodes)) continue;
    if (matched.length >= cap) {
      return { matched, capped: true };
    }
    matched.push(query);
  }

  return { matched, capped: false };
}
