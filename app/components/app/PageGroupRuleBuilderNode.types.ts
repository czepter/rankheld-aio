import type {
  PageGroupRuleField,
  PageGroupRuleMode,
} from "~~/shared/utils/page-group-match";

export type DraftPageGroupRuleLeaf = {
  kind: "rule";
  id: string;
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
  not?: boolean;
};

export type DraftPageGroupRuleGroup = {
  kind: "group";
  id: string;
  operator: "and" | "or";
  not?: boolean;
  rules: DraftPageGroupRuleNode[];
};

export type DraftPageGroupRuleNode =
  | DraftPageGroupRuleLeaf
  | DraftPageGroupRuleGroup;
