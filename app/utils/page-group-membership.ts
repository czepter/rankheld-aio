/* Which page groups hold a page, decided by the same matcher the server uses. */
import type {
  PageGroupRuleNodeDto,
  PageGroupSummary,
} from "~~/shared/types/page-groups";
import {
  normalizePageGroupText,
  pageMatchesRuleNodes,
  type PageGroupMatchCandidate,
  type PageGroupRuleTreeNode,
} from "~~/shared/utils/page-group-match";

export function toPageMatcherNode(
  node: PageGroupRuleNodeDto,
): PageGroupRuleTreeNode {
  if (node.kind === "group") {
    return {
      kind: "group",
      operator: node.operator,
      not: node.not ?? false,
      rules: node.rules.map(toPageMatcherNode),
    };
  }
  return {
    kind: "rule",
    field: node.field,
    mode: node.mode,
    term: node.term,
    normalizedTerm: normalizePageGroupText(node.term),
    not: node.not ?? false,
  };
}

export function pageGroupsContaining<
  T extends Pick<PageGroupSummary, "ruleTree" | "rules">,
>(groups: readonly T[], page: PageGroupMatchCandidate): T[] {
  return groups.filter((group) => {
    const nodes = group.ruleTree.length > 0 ? group.ruleTree : group.rules;
    return pageMatchesRuleNodes(page, nodes.map(toPageMatcherNode));
  });
}
