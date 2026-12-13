export const MAX_TARGET_KEYWORD_LENGTH = 120;
export const MAX_TARGET_PLACE_LENGTH = 80;

export const PAGE_TARGET_FILTERS = ["all", "set", "unset"] as const;
export type PageTargetFilter = (typeof PAGE_TARGET_FILTERS)[number];

export type PageTargetValue = { keyword: string; place: string | null };

/** `source` says what the proposal rests on; only `search` carries figures. */
export type PageTargetSuggestion = {
  keyword: string;
  source: "tracked" | "search" | "assigned";
  clicks?: number;
  impressions?: number;
};

export type PageTargetItem = {
  pageId: string;
  url: string;
  title: string | null;
  target: PageTargetValue | null;
  suggestion: PageTargetSuggestion | null;
};

export type PageTargetList = {
  pages: PageTargetItem[];
  /** Over the search, whatever the filter. */
  counts: { total: number; withTarget: number };
  page: number;
  pageSize: number;
  /** Pages matching search and filter. */
  matching: number;
};

export type PageTargetState = {
  target: PageTargetValue | null;
  suggestion: PageTargetSuggestion | null;
};
