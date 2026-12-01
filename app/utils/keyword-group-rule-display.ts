/* A keyword rule tree as one sentence, for places without room for rows. */
import type { KeywordGroupRuleDto } from "~~/shared/types/keyword-groups";
import type { RuleMode, RuleOperator, RuleTreeInput } from "./rule-rows";

/** The app's translator; the rule words are the ones the rule rail uses. */
export type RuleTextTranslate = (
  key: string,
  named?: Record<string, unknown>,
) => string;

type LeafRule = { mode: RuleMode; term: string; not?: boolean };

type RuleTextExpression = {
  text: string;
  operator: RuleOperator | null;
  partCount: number;
};

const formatLeafRule = (t: RuleTextTranslate, rule: LeafRule) => {
  const term = rule.term.trim();
  if (!term) return null;
  const words = rule.not ? "notMode" : "mode";
  return `${t(`detail.rules.${words}.${rule.mode}`)} ${term}`;
};

const joinerForOperator = (t: RuleTextTranslate, operator: RuleOperator) =>
  ` ${t(`detail.rules.joiner.${operator}`)} `;

const shouldWrapChild = (
  child: RuleTextExpression,
  parentOperator: RuleOperator,
) =>
  child.partCount > 1 &&
  child.operator !== null &&
  child.operator !== parentOperator;

/* "not (…)" carries its own brackets, so a parent adds none. */
const negated = (
  t: RuleTextTranslate,
  text: string,
  partCount: number,
): RuleTextExpression => ({
  text: t("detail.rules.negatedText", { rules: text }),
  operator: null,
  partCount,
});

const leafExpression = (
  t: RuleTextTranslate,
  rule: LeafRule,
): RuleTextExpression | null => {
  const text = formatLeafRule(t, rule);
  return text ? { text, operator: null, partCount: 1 } : null;
};

const formatRuleNode = (
  t: RuleTextTranslate,
  node: RuleTreeInput,
): RuleTextExpression | null => {
  if (node.kind !== "group") return leafExpression(t, node);

  const children = node.rules
    .map((child) => formatRuleNode(t, child))
    .filter((child): child is RuleTextExpression => child !== null);

  if (children.length === 0) return null;

  if (children.length === 1) {
    const child = children[0]!;
    return node.not ? negated(t, child.text, child.partCount) : child;
  }

  const text = children
    .map((child) =>
      shouldWrapChild(child, node.operator) ? `(${child.text})` : child.text,
    )
    .join(joinerForOperator(t, node.operator));

  return node.not
    ? negated(t, text, children.length)
    : { text, operator: node.operator, partCount: children.length };
};

function joinTopLevel(t: RuleTextTranslate, expressions: RuleTextExpression[]) {
  if (expressions.length === 0) return null;
  if (expressions.length === 1) return expressions[0]!.text;

  return expressions
    .map((expression) =>
      shouldWrapChild(expression, "or")
        ? `(${expression.text})`
        : expression.text,
    )
    .join(joinerForOperator(t, "or"));
}

export function formatKeywordGroupRuleText(
  t: RuleTextTranslate,
  ruleTree: readonly RuleTreeInput[],
  legacyRules: readonly (LeafRule | KeywordGroupRuleDto)[],
) {
  const treeExpressions = ruleTree
    .map((node) => formatRuleNode(t, node))
    .filter((node): node is RuleTextExpression => node !== null);

  if (treeExpressions.length > 0) return joinTopLevel(t, treeExpressions);

  const legacyExpressions = legacyRules
    .map((rule) => leafExpression(t, rule))
    .filter((rule): rule is RuleTextExpression => rule !== null);

  return joinTopLevel(t, legacyExpressions);
}
