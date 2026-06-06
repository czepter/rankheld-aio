import type { KeywordGroupRuleMode } from "../utils/keyword-group-match";

export type { KeywordGroupRuleMode };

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

/** Rule as entered in the create/edit form and sent in request bodies. */
export type KeywordGroupRuleInput = {
  mode: KeywordGroupRuleMode;
  term: string;
};

/** Rule as returned by the API (term is the original text the user typed). */
export type KeywordGroupRuleDto = {
  id: string;
  mode: KeywordGroupRuleMode;
  term: string;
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
};

export type KeywordGroupDetail = KeywordGroupSummary & {
  rules: KeywordGroupRuleDto[];
};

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
export type KeywordGroupListResponse = { groups: KeywordGroupDetail[] };
export type KeywordGroupMutationResponse = { group: KeywordGroupDetail };
export type KeywordGroupSuggestionsResponse = {
  suggestions: KeywordGroupSuggestionDto[];
};
