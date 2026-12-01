import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { toKeywordGroupRuleNodes } from "~~/shared/utils/keyword-group-match";

/** The rule tree of a SERP group, from the rules the group list returns. */
export const serpGroupRuleTree = (
  rules: ReadonlyArray<{ mode: string; term: string }>,
) =>
  toKeywordGroupRuleNodes(
    rules.map((rule) => ({
      ...rule,
      normalizedTerm: normalizeProjectKeywordQuery(rule.term),
    })),
  );
