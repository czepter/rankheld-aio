import type { KeywordGroupRuleMode } from "~~/shared/utils/keyword-group-match";
import type { PageGroupRuleField } from "~~/shared/utils/page-group-match";

export const KEYWORD_GROUP_RULE_TREE_OPERATORS = ["and", "or"] as const;

export type DraftKeywordGroupRuleLeaf = {
  kind: "rule";
  id: string;
  mode: KeywordGroupRuleMode;
  term: string;
  not: boolean;
};

export type DraftKeywordGroupRuleGroup = {
  kind: "group";
  id: string;
  operator: (typeof KEYWORD_GROUP_RULE_TREE_OPERATORS)[number];
  not: boolean;
  rules: DraftKeywordGroupRuleNode[];
};

export type DraftKeywordGroupRuleNode =
  DraftKeywordGroupRuleLeaf | DraftKeywordGroupRuleGroup;

export type DraftKeywordGroupRuleActions = {
  addGroup: (
    path: number[],
    operator?: DraftKeywordGroupRuleGroup["operator"],
  ) => void;
  addRule: (path: number[]) => void;
  removeNode: (path: number[]) => void;
  setGroupOperator: (
    path: number[],
    operator: DraftKeywordGroupRuleGroup["operator"],
  ) => void;
  toggleGroupNot: (path: number[]) => void;
  setRuleMode: (path: number[], mode: KeywordGroupRuleMode) => void;
  setRuleTerm: (path: number[], term: string) => void;
  toggleRuleNot: (path: number[]) => void;
  /** Only editors whose rules name a field have it. */
  setRuleField?: (path: number[], field: PageGroupRuleField) => void;
};
