import type { BrandRuleEffect, BrandRuleMode } from "../utils/brand-match";

export type BrandRuleDto = {
  effect: BrandRuleEffect;
  mode: BrandRuleMode;
  term: string;
};

export type BrandRulesResponse = {
  /** Brand name and variants from the project context (`getBrandTerms`). */
  terms: string[];
  rules: BrandRuleDto[];
  /** False while neither a term nor a `brand` rule exists. */
  hasBrandTerms: boolean;
};

export type BrandRulePreviewQuery = {
  query: string;
  clicks: number;
  impressions: number;
};

export type BrandRulePreviewResponse = {
  /** The 50 matched queries with the most clicks in the last 28 days. */
  queries: BrandRulePreviewQuery[];
  matchedQueries: number;
  /** Matched clicks / all query-level clicks, 0..1; null without clicks. */
  matchedShare: number | null;
  /**
   * For each rule of the request, in the same order, how many distinct queries
   * its pattern matches in the window, whatever its effect.
   */
  ruleMatches: number[];
  window: { startDate: string; endDate: string };
};

export type BrandSplitSegment = {
  clicks: number;
  impressions: number;
  position: number | null;
};

export type BrandSplitPoint = {
  date: string;
  brand: BrandSplitSegment;
  nonBrand: BrandSplitSegment;
};

export type BrandSplitResponse = {
  /**
   * `not_connected`: the project has no Search Console property (show the
   * connect gate). `no_terms`: no brand name or `brand` rule yet. `rebuilding`:
   * the rollup for the current rules is being built. `no_data`: built, but
   * the property has no query-level rows in the range.
   */
  status: "ready" | "rebuilding" | "no_terms" | "not_connected" | "no_data";
  /** Brand/non-brand series. Empty unless `status` is `ready`. */
  series: BrandSplitPoint[];
  /**
   * `week` when each point is one whole Bing week (its `date` is the week's
   * first day), as for Bing and both sources; absent for daily points.
   */
  granularity?: "week";
  /** The unsplit property series, used while `status` is not `ready`. */
  unsplit: { date: string; clicks: number; impressions: number }[];
  totals: {
    brandClicks: number;
    nonBrandClicks: number;
    /** `gsc_daily` property total; never derived by subtracting levels. */
    propertyClicks: number;
  };
  /** The hidden-queries note applies whenever the split is shown. */
  hiddenQueriesNote: boolean;
};

export type GscChangeRow = {
  /** Query text or page URL. */
  key: string;
  clicksNow: number;
  clicksBefore: number;
  difference: number;
  impressionsNow: number;
  impressionsBefore: number;
  positionNow: number | null;
  positionBefore: number | null;
  /** Only in the current window / only in the comparison window. */
  state: "new" | "dropped" | "existing";
  /** keyword_queries cuid or pages cuid for the detail link; null when unknown. */
  id: string | null;
};

export type GscChangesResponse = {
  dimension: "query" | "page";
  gained: GscChangeRow[];
  lost: GscChangeRow[];
  window: { startDate: string; endDate: string };
  comparisonWindow: { startDate: string; endDate: string };
  /** True when the requested range was longer than 90 days and was shortened. */
  windowShortened: boolean;
};

export type GscCountryOption = {
  /** Lower-case three-letter code as stored. */
  code: string;
  name: { de: string; en: string };
  clicks: number;
};

export type GscCountriesResponse = {
  countries: GscCountryOption[];
};
