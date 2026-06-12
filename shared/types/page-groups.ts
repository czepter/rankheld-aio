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

export type PageGroupTrendPoint = {
  date: string;
  clicks: number;
  impressions?: number;
  position?: number;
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

export type PageGroupDeltas = {
  clicks: number | null;
  impressions: number | null;
  ctr: number;
  position: number;
};

export type PageGroupCoverage = {
  pageCount: number;
  pageCountDelta: number;
  bestPosition: number | null;
  bestPositionDelta: number;
  top3Count: number;
  top3CountDelta: number;
  top10Count: number;
  top10CountDelta: number;
};

export type PageGroupDetail = PageGroupSummary & {
  trend: PageGroupTrendPoint[];
  deltas: PageGroupDeltas;
  coverage: PageGroupCoverage;
  bestPage: PageGroupPageRow | null;
  lastDate: string | null;
};

export type PageGroupListResponse = { groups: PageGroupSummary[] };
export type PageGroupMutationResponse = { group: PageGroupDetail };

export type PageGroupDetailResponse = {
  group: PageGroupDetail | null;
  pages: PageGroupPageRow[];
  capped: boolean;
  bestPage: PageGroupPageRow | null;
  trend: PageGroupTrendPoint[];
  deltas: PageGroupDeltas;
  coverage: PageGroupCoverage;
  lastDate: string | null;
};
