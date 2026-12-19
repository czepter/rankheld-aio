import type {
  KeywordGroupRuleMode,
  KeywordGroupRuleTreeOperator,
} from "../utils/keyword-group-match";

export type KeywordGroupRuleInputLeaf = {
  /**
   * Optional `kind` keeps backward compatibility for existing payloads that
   * only send `{ mode, term }`.
   */
  kind?: "rule";
  mode: KeywordGroupRuleMode;
  term: string;
  not?: boolean;
};

export type KeywordGroupRuleInputGroup = {
  kind: "group";
  operator: KeywordGroupRuleTreeOperator;
  rules: KeywordGroupRuleInput[];
  not?: boolean;
};

/**
 * Tree-aware group input payload used by create/edit forms.
 */
export type KeywordGroupRuleInput =
  KeywordGroupRuleInputLeaf | KeywordGroupRuleInputGroup;

/** Rule as returned by the API (term is the original text the user typed). */
export type KeywordGroupRuleDto = {
  id: string;
  mode: KeywordGroupRuleMode;
  term: string;
  not?: boolean;
};

export type KeywordGroupRuleGroupDto = {
  kind: "group";
  id: string;
  operator: KeywordGroupRuleTreeOperator;
  not?: boolean;
  rules: KeywordGroupRuleNodeDto[];
};

export type KeywordGroupRuleNodeDto =
  (KeywordGroupRuleDto & { kind?: "rule" }) | KeywordGroupRuleGroupDto;

/**
 * Daily point for a group's trend chart. Matches the server's
 * DailyProjectQueryTrendRow shape (positions can be null) and is accepted by
 * AppPrototypeTrendChart.
 */
export type KeywordGroupTrendPoint = {
  date: string;
  clicks: number;
  impressions?: number;
  position?: number;
};

/** Per-group row for the groups list (metrics rolled up over member queries). */
export type KeywordGroupSummary = {
  id: string;
  name: string;
  ruleCount: number;
  matchedQueryCount: number;
  capped: boolean;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  /**
   * Distinct pages the group's keywords ranked on in the window. List endpoint
   * only — the detail endpoint carries this as `coverage.pageCount` instead.
   */
  pageCount?: number;
  /**
   * Active-keyword count (impressions > 0) change vs the equal-length previous
   * window. Positive = the group gained ranking keywords. List endpoint only.
   */
  activeKeywordDelta?: number | null;
  /**
   * Clicks change vs the equal-length previous window (current − previous).
   * Positive = the group gained clicks. List endpoint only.
   */
  deltaClicks?: number | null;
  /**
   * Impressions change vs the equal-length previous window (current − previous).
   * Positive = the group gained impressions. List endpoint only.
   */
  deltaImpressions?: number | null;
  /** Flat rules for legacy rendering (e.g. quick displays). */
  rules: KeywordGroupRuleDto[];
  /** Full logical structure for exact matching and structured editing. */
  ruleTree: KeywordGroupRuleNodeDto[];
};

export type KeywordGroupDetail = KeywordGroupSummary;

/** One member query inside the group-detail "Keywords in dieser Gruppe" table. */
export type KeywordGroupMemberRow = {
  /** keywordQueries cuid when known (links to the keyword detail), else the raw query. */
  id: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  /** Only Bing reports the query: the weekly Bing history is its detail page. */
  bingOnly?: boolean;
};

export type KeywordGroupDeltas = {
  clicks: number | null;
  impressions: number | null;
  ctr: number;
  position: number;
};

export type KeywordGroupCoverage = {
  pageCount: number;
  pageCountDelta: number;
  bestPosition: number | null;
  bestPositionDelta: number;
  top3Count: number;
  top3CountDelta: number;
  top10Count: number;
  top10CountDelta: number;
};

export type KeywordGroupRankingPage = {
  id: string;
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type KeywordGroupDetailResponse = {
  group: KeywordGroupDetail | null;
  members: KeywordGroupMemberRow[];
  capped: boolean;
  trend: KeywordGroupTrendPoint[];
  deltas: KeywordGroupDeltas;
  coverage: KeywordGroupCoverage;
  pages: KeywordGroupRankingPage[];
  bestPage: KeywordGroupRankingPage | null;
  lastDate: string | null;
};

export type KeywordGroupSuggestionDto = {
  term: string;
  matchedQueryCount: number;
  clicks: number;
  impressions: number;
};

// The list includes each group's rules so the inline "group by" toggle on the
// queries page can resolve the "Ungruppiert" bucket client-side with the shared
// matcher, while group metrics stay server-exact.
export type KeywordGroupListResponse = { groups: KeywordGroupSummary[] };
export type KeywordGroupMutationResponse = { group: KeywordGroupDetail };
export type KeywordGroupSuggestionsResponse = {
  suggestions: KeywordGroupSuggestionDto[];
};
