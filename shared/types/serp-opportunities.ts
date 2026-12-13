import type {
  OpportunityValueBasis,
  ScoreWeights,
} from "../utils/opportunity-score";
import type { SerpFetchFrequency } from "../utils/serp-fetch-frequency";
import type {
  StrikingDistancePart,
  StrikingDistanceSerpDevice,
  StrikingDistanceSerpPositions,
  StrikingDistanceValueMissingReason,
  StrikingDistanceWindow,
} from "./striking-distance";

/**
 * One tracked keyword whose best position (desktop or mobile) is 4 to 20. A
 * keyword is one market: the same text in two locations is two rows.
 */
export type SerpOpportunityRow = {
  /** Stable key of the row: text, location and language. */
  key: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  /** Cached name, e.g. "Jena,Thuringia,Germany"; null for a code the cache lacks. */
  locationName: string | null;
  groupId: string | null;
  groupName: string | null;
  desktop: StrikingDistanceSerpDevice | null;
  mobile: StrikingDistanceSerpDevice | null;
  searchVolume: number | null;
  /** The better of the two tracked positions (4 to 20). */
  bestPosition: number;
  /** The page that ranks on the better device. */
  rankingUrl: string | null;
  /** The project page the ranking URL belongs to (page detail), when it has one. */
  rankingPageId: string | null;
  fetchFrequency: SerpFetchFrequency;
  lastMeasuredAt: string | null;
  /** Positions of the better device over the last days, oldest first; null on a day without rank. */
  trend: (number | null)[];
  /** 0 to 100, rounded. */
  score: number;
  /** `raw` is the monthly search volume; null counts as 0. */
  demand: StrikingDistancePart<number | null>;
  /** `raw` is what the ranking page did in the analytics window. */
  value: StrikingDistancePart<number | null> & {
    basis: OpportunityValueBasis | null;
  };
  /** `raw` is `(21 − best position) / 17`. */
  reachability: StrikingDistancePart<number>;
  valueMissing: boolean;
  valueMissingReason: StrikingDistanceValueMissingReason | null;
};

export type SerpOpportunitiesResponse = {
  /** The requested page of the first 100 matches in the requested order. */
  rows: SerpOpportunityRow[];
  /** Keywords inside the band that match the filters, before the row limit. */
  totalMatches: number;
  /** Active tracked keywords of the project, in or out of the band. */
  trackedTotal: number;
  /** Markets and groups of the keywords in the band, for the filters. */
  locations: { code: number; name: string | null }[];
  groups: { id: string; name: string }[];
  /** ISO timestamp of the newest measurement of any tracked keyword. */
  lastMeasuredAt: string | null;
  weights: ScoreWeights;
  valueBasis: OpportunityValueBasis | null;
  analytics: {
    status: "ok" | "missing" | "reauth";
    configured: boolean;
  };
};

/** The panel of one tracked keyword. */
export type SerpOpportunityDetail = {
  keyword: string;
  /** The days of the chart (the last 28 days, ending today). */
  window: StrikingDistanceWindow;
  serpPositions: StrikingDistanceSerpPositions;
  /** What Search Console has for the same text in the window; empty without any. */
  gsc: {
    hasProperty: boolean;
    pages: {
      url: string;
      impressions: number;
      clicks: number;
      position: number;
    }[];
  };
};
