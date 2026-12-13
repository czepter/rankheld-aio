import type {
  OpportunityValueBasis,
  OpportunityValueMissingReason,
  ScoreWeights,
} from "../utils/opportunity-score";
import type { SerpFetchFrequency } from "../utils/serp-fetch-frequency";
import type { SearchOpportunityPart } from "./search-opportunities";

export type StrikingDistanceWindow = {
  startDate: string;
  endDate: string;
};

/**
 * One part of a query score, shaped like a part of the page ranking. The
 * percentile is the place among ALL queries in the band (0 to 1), `points`
 * what the part adds to the score (`100 × weight × percentile`).
 */
export type StrikingDistancePart<TRaw> = SearchOpportunityPart<TRaw> & {
  points: number;
};

/**
 * Why a query has no business value. `no_analytics_data`: connected, but not a
 * single landing page is stored for the window, for example while the first
 * fetch runs.
 */
export type StrikingDistanceValueMissingReason =
  | "analytics_not_connected"
  | "no_analytics_data"
  | OpportunityValueMissingReason;

/**
 * One device of a tracked keyword, as the SERP tracking last measured it.
 * `position` is null while the first measurement is pending and on a day the
 * project does not rank.
 */
export type StrikingDistanceSerpDevice = {
  /** tracked_keywords cuid, for the keyword page. */
  trackedKeywordId: string;
  position: number | null;
  previousPosition: number | null;
  /** previous position minus current position: positive is better. */
  change: number | null;
  /** No measurement yet. */
  pending: boolean;
};

/**
 * What the SERP tracking knows about a keyword: a device that is not tracked is
 * null. Search volume and ranking URL belong to the keyword, not to a device.
 */
export type StrikingDistanceSerp = {
  desktop: StrikingDistanceSerpDevice | null;
  mobile: StrikingDistanceSerpDevice | null;
  searchVolume: number | null;
  /** The page that ranks today on the better device; null when none ranks. */
  rankingUrl: string | null;
  fetchFrequency: SerpFetchFrequency;
  /** ISO timestamp of the newest measurement of either device. */
  lastMeasuredAt: string | null;
};

export type StrikingDistanceRow = {
  /**
   * keyword_queries cuid for the link to the keyword detail page. `null` for
   * a query the project has no keyword_queries row for: such a row renders
   * unlinked.
   */
  id: string | null;
  query: string;
  impressions: number;
  clicks: number;
  /** Percent (0 to 100), two decimals: total clicks over total impressions. */
  ctr: number;
  /** Impression-weighted average position of the window, two decimals. */
  position: number;
  /**
   * The page with the most impressions for this query, across all countries
   * (the query-and-page table has no country dimension).
   */
  bestPage: { url: string; impressions: number } | null;
  /** previous position minus current position: positive is better. `null` without a previous value. */
  change: number | null;
  /** 0 to 100, rounded. */
  score: number;
  /** `raw` is the impressions of the window. */
  demand: StrikingDistancePart<number>;
  /**
   * `raw` is what the best page's landing page did in the window, in the unit
   * of `basis`. Without analytics data `raw`, `percentile` and `basis` are null and
   * the weight is 0: there is no value part.
   */
  value: StrikingDistancePart<number | null> & {
    basis: OpportunityValueBasis | null;
  };
  /** `raw` is `(21 − position) / 17`. */
  reachability: StrikingDistancePart<number>;
  /** True when `value.raw` is null. */
  valueMissing: boolean;
  valueMissingReason: StrikingDistanceValueMissingReason | null;
  /**
   * The tracked keyword the query matches (same normalisation as the keyword
   * queries). `null` when the project does not track it.
   */
  serp: StrikingDistanceSerp | null;
};

export type StrikingDistanceResponse = {
  /** The requested page of the first 100 matches in the requested order. */
  rows: StrikingDistanceRow[];
  /** Queries inside the band before the row limit. */
  totalMatches: number;
  hasProperty: boolean;
  /** The window actually evaluated. `null` when the project has no data in the requested range. */
  window: StrikingDistanceWindow | null;
  comparisonWindow: StrikingDistanceWindow | null;
  /** The requested range was longer than the maximum and was cut short. */
  windowClamped: boolean;
  /** Newest day with Search Console data inside the requested range. */
  dataThrough: string | null;
  /** ISO timestamp of the last property sync. */
  lastSyncAt: string | null;
  /** Weights the scores were built with; `value` is 0 without analytics data. */
  weights: ScoreWeights;
  /** Unit of the value part; null without analytics or without data. */
  valueBasis: OpportunityValueBasis | null;
  analytics: {
    /** `ok` | `missing` | `reauth`, as the setup gates report it. */
    status: "ok" | "missing" | "reauth";
    /** The instance has Google OAuth set up at all. */
    configured: boolean;
  };
};

/** The detail panel of one query. */
export type StrikingDistanceQueryDetail = {
  query: string;
  hasProperty: boolean;
  /** The same window as the list; null without data in the range. */
  window: StrikingDistanceWindow | null;
  /** Country of the daily positions, as requested (`all` or ISO 3166-1 alpha-3). */
  country: string;
  /** One entry per day of the window; null on a day without data. */
  positions: { date: string; position: number | null }[];
  /** Pages that ranked for the query, most impressions first. */
  pages: {
    url: string;
    impressions: number;
    clicks: number;
    position: number;
  }[];
  /**
   * Always `all`: query and page exist only without a country, so under a
   * country filter `pages` still covers all countries.
   */
  pageAttributionCountryScope: "all";
  /**
   * The SERP position per measured day of the same window, per tracked device;
   * null for a device the project does not track.
   */
  serpPositions: StrikingDistanceSerpPositions;
};

/** Days on which a tracked device was measured; a day without rank is null. */
export type StrikingDistanceSerpPositions = {
  desktop: { date: string; position: number | null }[] | null;
  mobile: { date: string; position: number | null }[] | null;
};
