import type {
  KeywordGroupRuleDto,
  KeywordGroupRuleNodeDto,
} from "~~/shared/types/keyword-groups";
import type {
  KeywordGroupRuleMode,
  KeywordGroupRuleTreeOperator,
} from "~~/shared/utils/keyword-group-match";

type RuleTextExpression = {
  text: string;
  operator: KeywordGroupRuleTreeOperator | null;
  partCount: number;
};

const formatLeafRule = (rule: {
  mode: KeywordGroupRuleMode;
  term: string;
  not?: boolean;
}) => {
  const term = rule.term.trim();
  if (!term) return null;

  switch (rule.mode) {
    case "contains":
      return rule.not ? `enthält nicht ${term}` : `enthält ${term}`;
    case "starts_with":
      return rule.not ? `beginnt nicht mit ${term}` : `beginnt mit ${term}`;
    case "ends_with":
      return rule.not ? `endet nicht mit ${term}` : `endet mit ${term}`;
    case "exact":
      return rule.not ? `ist nicht exakt ${term}` : `ist exakt ${term}`;
  }
};

const joinerForOperator = (operator: KeywordGroupRuleTreeOperator) =>
  operator === "and" ? " und " : " oder ";

const shouldWrapChild = (
  child: RuleTextExpression,
  parentOperator: KeywordGroupRuleTreeOperator,
) =>
  child.partCount > 1 &&
  child.operator !== null &&
  child.operator !== parentOperator;

const formatRuleNode = (
  node: KeywordGroupRuleNodeDto,
): RuleTextExpression | null => {
  if (node.kind !== "group") {
    const text = formatLeafRule(node);
    return text
      ? {
          text,
          operator: null,
          partCount: 1,
        }
      : null;
  }

  const children = node.rules
    .map((child) => formatRuleNode(child))
    .filter((child): child is RuleTextExpression => child !== null);

  if (children.length === 0) return null;

  if (children.length === 1) {
    const child = children[0]!;
    if (!node.not) return child;

    return {
      text: `nicht (${child.text})`,
      operator: child.operator,
      partCount: child.partCount,
    };
  }

  const text = children
    .map((child) =>
      shouldWrapChild(child, node.operator) ? `(${child.text})` : child.text,
    )
    .join(joinerForOperator(node.operator));

  return {
    text: node.not ? `nicht (${text})` : text,
    operator: node.operator,
    partCount: children.length,
  };
};

const formatLegacyRule = (
  rule: KeywordGroupRuleDto,
): RuleTextExpression | null => {
  const text = formatLeafRule(rule);
  return text
    ? {
        text,
        operator: null,
        partCount: 1,
      }
    : null;
};

function joinTopLevel(expressions: RuleTextExpression[]) {
  if (expressions.length === 0) return null;
  if (expressions.length === 1) return expressions[0]!.text;

  return expressions
    .map((expression) =>
      shouldWrapChild(expression, "or")
        ? `(${expression.text})`
        : expression.text,
    )
    .join(joinerForOperator("or"));
}

export function formatKeywordGroupRuleText(
  ruleTree: readonly KeywordGroupRuleNodeDto[],
  legacyRules: readonly KeywordGroupRuleDto[],
) {
  const treeExpressions = ruleTree
    .map((node) => formatRuleNode(node))
    .filter((node): node is RuleTextExpression => node !== null);

  if (treeExpressions.length > 0) return joinTopLevel(treeExpressions);

  const legacyExpressions = legacyRules
    .map((rule) => formatLegacyRule(rule))
    .filter((rule): rule is RuleTextExpression => rule !== null);

  return joinTopLevel(legacyExpressions);
}
