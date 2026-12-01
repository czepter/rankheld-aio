/* A group's rule tree as the flat, indented rows of the rail, and what the rule
   editors may do with one. */
import type {
  DraftKeywordGroupRuleGroup,
  DraftKeywordGroupRuleLeaf,
  DraftKeywordGroupRuleNode,
} from "~/components/app/KeywordGroupRuleBuilderNode.types";

export type RuleRowField = "query" | "title" | "url";
export type RuleMode = "contains" | "starts_with" | "ends_with" | "exact";
export type RuleOperator = "and" | "or";

export type RuleTreeInput =
  | {
      kind: "group";
      operator: RuleOperator;
      not?: boolean;
      rules: RuleTreeInput[];
    }
  | {
      kind?: "rule";
      field?: "url" | "title";
      mode: RuleMode;
      term: string;
      not?: boolean;
    };

export type RuleRow = {
  /** How this row joins the one before it on the same level. */
  joiner: RuleOperator | null;
  depth: number;
} & (
  | {
      kind: "rule";
      field: RuleRowField;
      mode: RuleMode;
      term: string;
      negated: boolean;
    }
  /** Opens a bracket; the rows indented below it belong to it. */
  | { kind: "group"; negated: boolean }
);

type WrapperCandidate = {
  kind?: string;
  not?: boolean;
  rules?: readonly unknown[];
};

const isGroup = (node: unknown) => (node as WrapperCandidate).kind === "group";

/**
 * Drops every group that holds nothing but another group, unless it negates it.
 * Storing a group wraps its rules in one more "or" group, so each save used to
 * add a level. A wrapper around one group matches what that group matches
 * whatever its operator is, but its operator must not outlive it: flattening
 * `or[and[a, b]]` by the outer operator would turn AND into OR.
 */
export function collapseRuleWrappers<T extends object>(node: T): T {
  const { kind, not, rules } = node as WrapperCandidate;
  if (kind !== "group" || !rules) return node;
  const children = (rules as readonly T[]).map((child) =>
    collapseRuleWrappers(child),
  );
  const only = children.length === 1 ? children[0]! : null;
  if (!not && only && isGroup(only)) return only;
  return { ...node, rules: children };
}

function nodeRows(
  node: RuleTreeInput,
  joiner: RuleOperator | null,
  depth: number,
): RuleRow[] {
  if (node.kind !== "group") {
    return [
      {
        kind: "rule",
        joiner,
        depth,
        field: node.field ?? "query",
        mode: node.mode,
        term: node.term,
        negated: node.not === true,
      },
    ];
  }
  if (node.rules.length === 0) return [];
  /* A bracket around one rule says nothing, unless it negates it. */
  if (node.rules.length === 1 && !node.not) {
    return nodeRows(node.rules[0]!, joiner, depth);
  }
  return [
    { kind: "group", joiner, depth, negated: node.not === true },
    ...listRows(node.rules, node.operator, depth + 1),
  ];
}

const listRows = (
  nodes: readonly RuleTreeInput[],
  operator: RuleOperator,
  depth: number,
): RuleRow[] =>
  nodes.flatMap((node, index) =>
    nodeRows(node, index === 0 ? null : operator, depth),
  );

/**
 * `tree` is the stored rule tree, `legacy` the flat rules of older payloads.
 * Several top-level entries are alternatives, as the matcher reads them.
 */
export function ruleRows(
  tree: readonly RuleTreeInput[],
  legacy: readonly RuleTreeInput[] = [],
): RuleRow[] {
  const nodes = (tree.length > 0 ? tree : legacy).map(collapseRuleWrappers);
  const root = nodes.length === 1 ? nodes[0]! : null;
  /* The one outer group needs no bracket of its own. */
  if (root?.kind === "group" && !root.not) {
    return listRows(root.rules, root.operator, 0);
  }
  return listRows(nodes, "or", 0);
}

export const countRuleRows = (rows: readonly RuleRow[]) =>
  rows.filter((row) => row.kind === "rule").length;

/**
 * What an edit form sends for its outer group; storing puts an "or" group around
 * it. Mostly that stored group holds the editor's outer group and nothing else.
 * Where it holds the rules themselves (several, or one that is no group), a
 * plain "or" sends its rules, or every save would add a level. `storedTree` is
 * the edited group's tree and missing for a new group.
 */
export function ruleListToSend<T extends object>(
  root: T,
  storedTree?: readonly RuleTreeInput[],
): T[] {
  const sent = collapseRuleWrappers(root);
  if (!storedTree) return [sent];
  const stored = (storedTree.length === 1 ? storedTree[0] : null) as
    WrapperCandidate | null | undefined;
  if (stored?.rules?.length === 1 && isGroup(stored.rules[0])) return [sent];
  const { kind, operator, not, rules } = sent as WrapperCandidate & {
    operator?: RuleOperator;
  };
  return kind === "group" && operator === "or" && !not
    ? [...(rules as readonly T[])]
    : [sent];
}

/** The draft as it would be saved: without blank rules and emptied groups. */
function withoutBlankRules(
  node: DraftKeywordGroupRuleNode,
): DraftKeywordGroupRuleNode | null {
  if (node.kind === "rule") return node.term.trim() ? node : null;
  const rules = node.rules.flatMap((child) => withoutBlankRules(child) ?? []);
  return rules.length > 0 ? { ...node, rules } : null;
}

const isDraftLeaf = (
  node: DraftKeywordGroupRuleNode,
): node is DraftKeywordGroupRuleLeaf => node.kind === "rule";

/**
 * What the simple editor would hold for a draft: one list of rules, how they are
 * joined and whether the list is negated. Null when that cannot say what the
 * draft saves, because a subgroup is left; flattening it would change what the
 * group matches. A subgroup without a term is not saved, so it does not count.
 */
export function simpleRuleDraft(draft: DraftKeywordGroupRuleGroup): {
  operator: RuleOperator;
  not: boolean;
  rules: DraftKeywordGroupRuleLeaf[];
} | null {
  const saved = withoutBlankRules(draft);
  if (!saved) return { operator: draft.operator, not: draft.not, rules: [] };
  /* The draft first, so that blank rows of a flat list stay on screen. */
  for (const candidate of [draft, saved]) {
    const root = collapseRuleWrappers<DraftKeywordGroupRuleNode>(candidate);
    if (root.kind === "group" && root.rules.every(isDraftLeaf)) {
      const { operator, not, rules } = root;
      return { operator, not, rules };
    }
  }
  return null;
}

/** True when a tree needs more than one flat list of rules. */
export function hasNestedRules(tree: readonly RuleTreeInput[]) {
  const nodes = tree.map(collapseRuleWrappers);
  const root = nodes.length === 1 ? nodes[0]! : null;
  const list = root?.kind === "group" ? root.rules : nodes;
  return list.some((node) => node.kind === "group");
}
