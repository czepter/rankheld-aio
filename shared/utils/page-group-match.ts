/**
 * Pure page-group match engine.
 *
 * Page groups match canonical project page rows, never raw GSC URL variants.
 * Callers are expected to pass rows after project page aggregation has resolved
 * canonical URLs and URL-shape variants.
 */

export const PAGE_GROUP_RULE_FIELDS = ["url", "title"] as const;
export const PAGE_GROUP_RULE_MODES = [
  "contains",
  "starts_with",
  "ends_with",
  "exact",
] as const;
export const PAGE_GROUP_RULE_TREE_OPERATORS = ["and", "or"] as const;
export const PAGE_GROUP_EXPRESSION_MODE = "expr" as const;

export type PageGroupRuleField = (typeof PAGE_GROUP_RULE_FIELDS)[number];
export type PageGroupRuleMode = (typeof PAGE_GROUP_RULE_MODES)[number];
export type PageGroupRuleTreeOperator =
  (typeof PAGE_GROUP_RULE_TREE_OPERATORS)[number];

export type PageGroupMatchCandidate = {
  id: string;
  url: string;
  title?: string | null;
};

type StoredPageGroupRule = {
  field?: string | null;
  mode: string;
  term: string;
  normalizedTerm: string;
};

export type PageGroupRule = {
  kind: "rule";
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
  normalizedTerm: string;
  not?: boolean;
};

export type PageGroupRuleTreeGroup = {
  kind: "group";
  operator: PageGroupRuleTreeOperator;
  not?: boolean;
  rules: PageGroupRuleTreeNode[];
};

export type PageGroupRuleTreeNode = PageGroupRule | PageGroupRuleTreeGroup;

export const PAGE_GROUP_MATCH_CAP = 2000;

export function normalizePageGroupText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isPageGroupRuleField(
  value: unknown,
): value is PageGroupRuleField {
  return (
    typeof value === "string" &&
    (PAGE_GROUP_RULE_FIELDS as readonly string[]).includes(value)
  );
}

export function isPageGroupRuleMode(
  value: unknown,
): value is PageGroupRuleMode {
  return (
    typeof value === "string" &&
    (PAGE_GROUP_RULE_MODES as readonly string[]).includes(value)
  );
}

export function isPageGroupRuleTreeOperator(
  value: unknown,
): value is PageGroupRuleTreeOperator {
  return (
    typeof value === "string" &&
    (PAGE_GROUP_RULE_TREE_OPERATORS as readonly string[]).includes(value)
  );
}

export function buildPageGroupRule(
  field: PageGroupRuleField,
  mode: PageGroupRuleMode,
  term: string,
): PageGroupRule {
  return {
    kind: "rule",
    field,
    mode,
    term: term.trim(),
    normalizedTerm: normalizePageGroupText(term),
  };
}

function parseRuleNode(raw: unknown): PageGroupRuleTreeNode | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const node = raw as Record<string, unknown>;
  const explicitKind = typeof node.kind === "string" ? node.kind : undefined;

  if (explicitKind === "group") {
    if (!isPageGroupRuleTreeOperator(node.operator)) return null;

    const rules = (Array.isArray(node.rules) ? node.rules : [])
      .map((rule) => parseRuleNode(rule))
      .filter((rule): rule is PageGroupRuleTreeNode => rule !== null);
    if (rules.length === 0) return null;

    return {
      kind: "group",
      operator: node.operator,
      not: node.not === true,
      rules,
    };
  }

  if (!isPageGroupRuleField(node.field) || !isPageGroupRuleMode(node.mode)) {
    return null;
  }

  const normalizedTerm =
    typeof node.normalizedTerm === "string"
      ? node.normalizedTerm
      : typeof node.term === "string"
        ? normalizePageGroupText(node.term)
        : "";
  if (!normalizedTerm) return null;

  return {
    kind: "rule",
    field: node.field,
    mode: node.mode,
    term: typeof node.term === "string" ? node.term : normalizedTerm,
    normalizedTerm,
    not: node.not === true,
  };
}

function parseExpressionTerm(term: string): PageGroupRuleTreeNode[] {
  try {
    const parsed = JSON.parse(term);
    const node = parseRuleNode(parsed);
    return node ? [node] : [];
  } catch {
    return [];
  }
}

export function toPageGroupRuleNodes(
  rows: readonly StoredPageGroupRule[],
): PageGroupRuleTreeNode[] {
  const nodes: PageGroupRuleTreeNode[] = [];

  for (const row of rows) {
    if (
      isPageGroupRuleField(row.field) &&
      isPageGroupRuleMode(row.mode) &&
      row.normalizedTerm
    ) {
      nodes.push({
        kind: "rule",
        field: row.field,
        mode: row.mode,
        term: row.term,
        normalizedTerm: row.normalizedTerm,
      });
      continue;
    }

    if (row.mode === PAGE_GROUP_EXPRESSION_MODE) {
      nodes.push(...parseExpressionTerm(row.term));
    }
  }

  return nodes;
}

function applyNot(negate: boolean, value: boolean): boolean {
  return negate ? !value : value;
}

function candidateFieldValue(
  page: PageGroupMatchCandidate,
  field: PageGroupRuleField,
): string {
  return field === "url" ? page.url : (page.title ?? "");
}

export function pageMatchesRule(
  page: PageGroupMatchCandidate,
  rule: PageGroupRule,
): boolean {
  const term = rule.normalizedTerm;
  if (!term) return false;

  const value = normalizePageGroupText(candidateFieldValue(page, rule.field));
  if (!value) return false;

  switch (rule.mode) {
    case "contains":
      return value.includes(term);
    case "starts_with":
      return value.startsWith(term);
    case "ends_with":
      return value.endsWith(term);
    case "exact":
      return value === term;
    default:
      return false;
  }
}

export function pageMatchesRuleNode(
  page: PageGroupMatchCandidate,
  node: PageGroupRuleTreeNode,
): boolean {
  if (node.kind === "rule") {
    return applyNot(node.not ?? false, pageMatchesRule(page, node));
  }

  if (node.rules.length === 0) return false;

  const matches =
    node.operator === "and"
      ? node.rules.every((child) => pageMatchesRuleNode(page, child))
      : node.rules.some((child) => pageMatchesRuleNode(page, child));

  return applyNot(node.not ?? false, matches);
}

export function pageMatchesRuleNodes(
  page: PageGroupMatchCandidate,
  nodes: readonly PageGroupRuleTreeNode[],
): boolean {
  return nodes.some((node) => pageMatchesRuleNode(page, node));
}

function countTreeLeaves(node: PageGroupRuleTreeNode): number {
  if (node.kind === "rule") return 1;
  return node.rules.reduce((sum, child) => sum + countTreeLeaves(child), 0);
}

export function countPageGroupRuleTreeLeaves(
  nodes: readonly PageGroupRuleTreeNode[],
): number {
  return nodes.reduce((sum, node) => sum + countTreeLeaves(node), 0);
}

export function filterPagesByRuleNodes<T extends PageGroupMatchCandidate>(
  pages: readonly T[],
  nodes: readonly PageGroupRuleTreeNode[],
  cap: number = PAGE_GROUP_MATCH_CAP,
): { matched: T[]; capped: boolean } {
  const matched: T[] = [];
  if (nodes.length === 0) return { matched, capped: false };

  for (const page of pages) {
    if (!pageMatchesRuleNodes(page, nodes)) continue;
    if (matched.length >= cap) {
      return { matched, capped: true };
    }
    matched.push(page);
  }

  return { matched, capped: false };
}
