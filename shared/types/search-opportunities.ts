import type {
  OPPORTUNITY_WEIGHTS,
  OpportunityValueBasis,
  OpportunityValueMissingReason,
} from "../utils/opportunity-score";

export type SearchOpportunityQuery = {
  query: string;
  impressions: number;
  clicks: number;
  position: number;
};

/** One of the three parts of a score, with the reason it has this size. */
export type SearchOpportunityPart<TRaw> = {
  raw: TRaw;
  /** Percentile among the project's candidate pages, 0 to 1. */
  percentile: number | null;
  /** Share of the score this part can contribute. */
  weight: number;
};

export type SearchOpportunityRow = {
  pageUrl: string;
  /** Slug of the page detail view; null when the URL has no `pages` row. */
  pageCuid: string | null;
  pageTitle: string | null;
  /** 0 to 100. */
  score: number;
  /** Sum of impressions of the page's candidate (query, page) pairs. */
  demand: SearchOpportunityPart<number> & { candidateQueries: number };
  /**
   * Key events in the window, the engagement rate (0 to 1) when `valueBasis`
   * is `engagement_rate`, or the organic visits when it is `visits` (the
   * source measures neither). Null raw and percentile: no value.
   */
  value: SearchOpportunityPart<number | null>;
  /** `(21 − avgPosition) / 17`, plus the position it comes from. */
  reachability: SearchOpportunityPart<number> & { avgPosition: number };
  /** True when the page has no matched analytics row (or too few sessions). */
  valueMissing: boolean;
  /** Why the value is missing; null while it is present. */
  valueMissingReason: OpportunityValueMissingReason | null;
  topQueries: SearchOpportunityQuery[];
};

export type SearchOpportunitiesResponse = {
  rows: SearchOpportunityRow[];
  /** Rows matching the filter, for paging. */
  total: number;
  /** Null until the first run has stored rows. */
  valueBasis: OpportunityValueBasis | null;
  /** Rows of the project without a business value, whatever the filter. */
  valueMissingCount: number;
  window: { startDate: string; endDate: string } | null;
  /**
   * How much analytics data the window holds: first and last day with a
   * landing-page row and how many of the `windowDays` days have one. A low
   * `daysWithData` means the business value rests on sparse data.
   */
  analyticsCoverage: {
    firstDay: string | null;
    lastDay: string | null;
    daysWithData: number;
    windowDays: number;
  } | null;
  computedAt: string | null;
  weights: typeof OPPORTUNITY_WEIGHTS;
  analytics: {
    /** `ok` | `missing` | `reauth`, as the setup gates report it. */
    status: "ok" | "missing" | "reauth";
    /** The instance has Google OAuth set up at all. */
    configured: boolean;
    /** The caller may connect a source (RANKH-111). */
    canConnect: boolean;
  };
};
