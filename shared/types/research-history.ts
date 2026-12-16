/**
 * The kinds of the shared research history (`research_searches`). A kind is
 * listed here by the task that starts writing it; RANKH-53 uses `competitors`
 * and `keyword_gap`, RANKH-54 `backlinks`, the "people also ask" lookups `paa`.
 */
export const RESEARCH_SEARCH_KINDS = [
  "keyword_ideas",
  "domain",
  "competitors",
  "keyword_gap",
  "backlinks",
  "paa",
] as const;
export type ResearchSearchKind = (typeof RESEARCH_SEARCH_KINDS)[number];

export function isResearchSearchKind(
  value: unknown,
): value is ResearchSearchKind {
  return (RESEARCH_SEARCH_KINDS as readonly unknown[]).includes(value);
}

/** Searches kept per project and kind. */
export const RESEARCH_HISTORY_LIMIT = 20;

/**
 * "People also ask" lookups are one entry per search term and click depth, and
 * every one was paid for: they are kept far longer than the other kinds.
 */
export const PAA_HISTORY_LIMIT = 500;

export function researchHistoryLimit(kind: string): number {
  return kind === "paa" ? PAA_HISTORY_LIMIT : RESEARCH_HISTORY_LIMIT;
}

/** One entry of the research history (any kind). */
export type ResearchSearchSummary = {
  cuid: string;
  kind: string;
  label: string;
  /** What was asked, without paging: the UI builds a localised text from it. */
  params: unknown;
  resultRows: number;
  /** What the search cost in total; null while owners may not see amounts (`spend.ownersSeeAmounts` off). */
  costUsd: number | null;
  createdAt: string;
  lastRunAt: string;
  /** The entry keeps a stored answer, so reopening it shows a result at no cost. */
  viewable: boolean;
};
