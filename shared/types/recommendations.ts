/**
 * The "Maßnahmen" page (RANKH-13): what is broken, which pages are worth
 * work, and steps that tick themselves from data. Shared by the route, the
 * MCP tool, the weekly mail and the page.
 *
 * Texts are never sentences here. Every rule and step carries `params`, which
 * the client interpolates into `recommendations.rules.<key>.*` and
 * `recommendations.steps.<key>.*`.
 */

export type RecommendationWindow = { startDate: string; endDate: string };

/** Where a row, column or step gets its data. */
export type RecommendationSource = "gsc" | "serp" | "audit" | "cwv" | "onpage";

/** One URL an on-page rule counted, as it was when the rule was computed. */
export type RecommendationRuleUrl = {
  url: string;
  statusCode: number | null;
  /** ISO time of the status check the row rests on; null if never checked. */
  checkedAt: string | null;
  /** Search Console clicks of the window; null without Search Console data. */
  clicks: number | null;
};

export type RecommendationRuleKey =
  | "fix-http-errors"
  | "fix-noindex-with-traffic"
  | "fix-canonical-elsewhere"
  | "fix-left-top-10"
  | "fix-audit-critical"
  | "tidy-sitemap-missing"
  | "tidy-queries-without-target"
  | "tidy-untracked-top-queries";

/** "Beheben" rows are `fix`, "Aufräumen" rows are `tidy`. */
export type RecommendationSection = "fix" | "tidy";

export type RecommendationRule = {
  key: RecommendationRuleKey;
  section: RecommendationSection;
  source: RecommendationSource;
  /** Affected pages, keywords, queries or findings. Always > 0. */
  count: number;
  /** 28-day Search Console clicks of the affected items; null when none apply. */
  clicksAtStake: number | null;
  /** Values for the i18n sentence, e.g. the largest example URL and its clicks. */
  params: Record<string, string | number>;
  /** Path relative to the project root, filter preselected, e.g. "/onpage/pages?problem=httpError". */
  path: string;
};

export type RecommendationQueryKind = "reach" | "snippet";

export type RecommendationCardQuery = {
  query: string;
  /** keyword_queries cuid for the keyword detail link; null when there is none. */
  keywordQueryId: string | null;
  kind: RecommendationQueryKind;
  impressions: number;
  clicks: number;
  /** Impression-weighted position over the window, two decimals. */
  position: number;
  /** Previous window position minus current: positive is better. */
  change: number | null;
  possibleClicks: number;
};

export type CwvMetricStatus = "good" | "needs-improvement" | "poor";

export type RecommendationCwvMetric = {
  value: number;
  status: CwvMetricStatus;
} | null;

export type RecommendationSignals = {
  gsc: {
    /** Up to 5 candidate queries, most possible clicks first. */
    queries: RecommendationCardQuery[];
    /** Whole page over the window. */
    clicks: number;
    impressions: number;
    /** Percent, two decimals. */
    ctr: number;
  };
  serp:
    | {
        status: "tracked";
        keyword: string;
        trackedKeywordId: string;
        /** null when not found in the last measurement, or unknown. */
        rank: number | null;
        /** The list ended early without the own page. Absent on older cards. */
        rankUnknown?: boolean;
        checkedDepth?: number | null;
        /** Rank 7 days ago minus rank now: positive is better. */
        change7d: number | null;
        /** Results between position 5 and the own rank. */
        aboveCount: number | null;
        localPack: boolean | null;
        measuredAt: string | null;
      }
    | { status: "untracked"; keyword: string };
  audit:
    | {
        status: "ok";
        runCuid: string;
        runDate: string;
        titleLength: number | null;
        /** Distinct internal source pages linking here in that run. */
        inboundLinks: number;
        siteMedianInboundLinks: number;
        wordCount: number | null;
      }
    /** The project has no completed audit run. */
    | { status: "none" }
    /** The latest completed run did not fetch this URL. */
    | { status: "not_fetched"; runCuid: string; runDate: string };
  cwv:
    | {
        status: "ok";
        measuredAt: string;
        lcp: RecommendationCwvMetric;
        inp: RecommendationCwvMetric;
        cls: RecommendationCwvMetric;
      }
    | { status: "none" };
};

export type RecommendationStepKey =
  | "track-top-query"
  | "shorten-title"
  | "write-meta-description"
  | "query-in-title"
  | "more-internal-links"
  | "expand-content"
  | "add-alt-texts"
  | "fix-lcp"
  | "fix-inp"
  | "fix-cls";

/**
 * Steps no rule generates any more. Kept in the union because cards still
 * store them; the planner closes the open ones. `fix-inp`: INP needs field
 * data, and a lab run has none.
 */
export const RETIRED_STEP_KEYS: readonly RecommendationStepKey[] = ["fix-inp"];

/** What run will check an open step next. */
export type RecommendationNextCheck = {
  kind: "audit" | "lighthouse" | "serp" | "now";
  /** ISO date when known (next scheduled audit run); null otherwise. */
  date: string | null;
};

export type RecommendationStep = {
  key: RecommendationStepKey;
  source: RecommendationSource;
  status: "open" | "done";
  /** Values for the i18n texts: current value, target, query, … */
  params: Record<string, string | number>;
  /** Up to 3 URLs, only for `more-internal-links`. */
  suggestions: string[];
  /** ISO date the step was detected done; null while open. */
  doneAt: string | null;
  nextCheck: RecommendationNextCheck | null;
};

export type RecommendationCard = {
  /** recommendation_cards cuid. */
  id: string;
  pageUrl: string;
  /** pages cuid for the page detail link; null when no pages row matches. */
  pageId: string | null;
  possibleClicks: number;
  /** Basis of the estimate: the kind contributing most possible clicks. */
  basis: RecommendationQueryKind;
  signals: RecommendationSignals;
  /** Done steps stay listed until the card leaves "Chancen". */
  steps: RecommendationStep[];
};

export type RecommendationVerdict = "measuring" | "worked" | "worse" | "none";

export type RecommendationEffectSide = {
  clicks: number;
  impressions: number;
  /** Impression-weighted position of the card's queries; null without data. */
  position: number | null;
};

export type RecommendationDoneCard = {
  id: string;
  pageUrl: string;
  pageId: string | null;
  /** Date the last step was detected done. */
  cutoff: string;
  steps: Array<{
    key: RecommendationStepKey;
    params: Record<string, string | number>;
  }>;
  effect: {
    /** Days of Search Console data after the cutoff, capped at 28. */
    daysMeasured: number;
    before: RecommendationEffectSide;
    after: RecommendationEffectSide;
    verdict: RecommendationVerdict;
  };
};

export type RecommendationsResponse = {
  /** null before the first computation for this project. */
  computedAt: string | null;
  window: RecommendationWindow | null;
  hasSearchConsole: boolean;
  rules: { fix: RecommendationRule[]; tidy: RecommendationRule[] };
  /** Open cards, most possible clicks first, at most 20. */
  cards: RecommendationCard[];
  /** Last 10 done cards of the past 90 days, newest cutoff first. */
  done: RecommendationDoneCard[];
};

/** Sidebar badge: fix rows plus open cards. */
export type RecommendationsCountResponse = { count: number };
