import type {
  PageGroupRuleField,
  PageGroupRuleMode,
  PageGroupRuleTreeOperator,
} from "../utils/page-group-match";

export type PageGroupRuleInputLeaf = {
  kind?: "rule";
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
  not?: boolean;
};

export type PageGroupRuleInputGroup = {
  kind: "group";
  operator: PageGroupRuleTreeOperator;
  rules: PageGroupRuleInput[];
  not?: boolean;
};

export type PageGroupRuleInput =
  | PageGroupRuleInputLeaf
  | PageGroupRuleInputGroup;

export type PageGroupRuleDto = {
  id: string;
  field: PageGroupRuleField;
  mode: PageGroupRuleMode;
  term: string;
  not?: boolean;
};

export type PageGroupRuleGroupDto = {
  kind: "group";
  id: string;
  operator: PageGroupRuleTreeOperator;
  not?: boolean;
  rules: PageGroupRuleNodeDto[];
};

export type PageGroupRuleNodeDto =
  | (PageGroupRuleDto & { kind?: "rule" })
  | PageGroupRuleGroupDto;

export type PageGroupPageRow = {
  id: string;
  url: string;
  title?: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change?: number | null;
};

export type PageGroupSummary = {
  id: string;
  name: string;
  ruleCount: number;
  matchedPageCount: number;
  capped: boolean;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  rules: PageGroupRuleDto[];
  ruleTree: PageGroupRuleNodeDto[];
};

export type PageGroupDetail = PageGroupSummary;

export type PageGroupListResponse = { groups: PageGroupSummary[] };
export type PageGroupMutationResponse = { group: PageGroupDetail };

export type PageGroupDetailResponse = {
  group: PageGroupDetail | null;
  pages: PageGroupPageRow[];
  capped: boolean;
  bestPage: PageGroupPageRow | null;
};
