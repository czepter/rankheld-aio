import type { CostEstimate } from "../utils/cost-estimate";
import type { SearchIntent } from "../utils/search-intent";

/** Where the ideas of a search come from (RANKH-49). */
export const KEYWORD_RESEARCH_SOURCES = [
  "auto",
  "phrase",
  "ideas",
  "related",
] as const;
export type KeywordResearchSource = (typeof KEYWORD_RESEARCH_SOURCES)[number];

/** Rows per seed a search may ask for. */
export const KEYWORD_RESEARCH_LIMITS = [150, 300, 500] as const;
export type KeywordResearchLimit = (typeof KEYWORD_RESEARCH_LIMITS)[number];

export const MAX_RESEARCH_SEEDS = 5;
export const MAX_RESEARCH_SEED_LENGTH = 200;

/**
 * `full`: the provider's research data covers the market (volume, difficulty,
 * intent). `basic`: only the Google Ads fallback answers (volume, CPC,
 * competition). `unknown`: the list of covered markets has not been loaded yet
 * (the locations sync never ran); the search runs as `basic` and the UI must
 * not claim the market is uncovered.
 */
export type KeywordResearchCoverage = "full" | "basic" | "unknown";

export type MonthlySearch = {
  year: number;
  month: number;
  searchVolume: number;
};

/**
 * One keyword of a result. Every metric the provider omits is `null` (an empty
 * cell), a real 0 stays 0.
 */
export type KeywordResearchRow = {
  keyword: string;
  normalizedKeyword: string;
  volume: number | null;
  cpc: number | null;
  /** 0 to 1. */
  competition: number | null;
  /** 0 to 100. */
  difficulty: number | null;
  intent: SearchIntent | null;
  monthlySearches: MonthlySearch[] | null;
  /**
   * The volume and monthly searches are the provider's clickstream-normalised
   * values. False when clickstream was not asked for or the provider had none
   * for this keyword.
   */
  clickstream: boolean;
  /** Rows whose words are the same in another order; only on the top row of a group. */
  variants?: KeywordResearchRow[];
  isTracked: boolean;
  isSaved: boolean;
};

/** What the request body of estimate and run carries. */
export type KeywordResearchInput = {
  /** Lines or commas in a string, or an array. */
  seeds: unknown;
  /** Country, region or city. Default: the project's own. */
  locationCode?: number;
  languageCode?: string;
  limit?: number;
  source?: KeywordResearchSource;
  clickstream?: boolean;
  groupVariants?: boolean;
};

export type KeywordResearchMarket = {
  /** What the user picked; a city or region when it is not a country. */
  locationCode: number;
  locationName: string | null;
  languageCode: string;
  /** The country the research data (difficulty, intent) comes from. */
  nationalLocationCode: number;
  nationalLocationName: string | null;
  /** True when volume, CPC and competition are local values. */
  isLocal: boolean;
};

/** A provider list a seed asks for. `adsIdeas` is the Google Ads fallback. */
export type KeywordResearchList = "phrase" | "ideas" | "related" | "adsIdeas";

/**
 * One line of what a search buys. Over all lines `units`, `expectedUsd` and
 * `maxUsd` add up to those of the estimate.
 */
export type KeywordResearchCostRow = {
  /** Provider calls still to buy; 0 when the line comes from the cache. */
  units: number;
  cached: boolean;
  /** Null while owners may not see amounts, as is `maxUsd`. */
  expectedUsd: number | null;
  /** With the related list `auto` may add for a seed. */
  maxUsd: number | null;
} & (
  | {
      /** The idea lists of one seed: the ones still to buy, when cached all. */
      kind: "seed";
      seed: string;
      lists: KeywordResearchList[];
    }
  /** The figures of the searched terms themselves. */
  | { kind: "overview"; terms: number }
  /** Volume, CPC and competition of the city or region. */
  | { kind: "local" }
);

export type KeywordResearchEstimate = CostEstimate & {
  breakdown: KeywordResearchCostRow[];
  seeds: {
    seed: string;
    cached: boolean;
    /**
     * An identical request to the provider timed out or failed after it may
     * have been charged, and is held for a few minutes so it is not paid
     * twice. Searching this seed again is refused until then
     * (`provider_timeout`), whatever the estimate shows.
     */
    blocked?: boolean;
  }[];
  coverage: KeywordResearchCoverage;
  market: KeywordResearchMarket;
};

export type KeywordSeedOverview = {
  volume: number | null;
  cpc: number | null;
  competition: number | null;
  difficulty: number | null;
  intent: SearchIntent | null;
  monthlySearches: MonthlySearch[] | null;
  clickstream: boolean;
};

export type KeywordSeedResult = {
  seed: string;
  overview: KeywordSeedOverview | null;
  rows: KeywordResearchRow[];
  requested: number;
  returned: number;
  cached: boolean;
  /**
   * What this seed cost in this run: its own calls, and its share of the local
   * volume call its city batch bought. A billed failure counts. Null while
   * owners may not see amounts.
   */
  costUsd: number | null;
  fetchedAt: string | null;
  /**
   * The shown figures are past their cache time: a new search pays again.
   * `fetchedAt` is the oldest of them.
   */
  stale: boolean;
  /** `wildcard_filtered` | `partial` (one of the seed's calls failed) */
  notice?: string;
  /**
   * With `notice: "partial"`: the first call of this seed that failed. A code
   * of `provider_timeout` means the request is held and a retry buys nothing
   * for a few minutes.
   */
  partialError?: { code: string; message: string };
  /** Set when this seed failed; the other seeds are unaffected. */
  error?: { code: string; message: string };
};

export type KeywordResearchResult = {
  search: { cuid: string };
  coverage: KeywordResearchCoverage;
  market: KeywordResearchMarket;
  /** The search asked for refined (clickstream) volumes. */
  clickstream: boolean;
  /**
   * Total of all calls of this run; 0 when everything came from the cache.
   * Null while owners may not see amounts.
   */
  costUsd: number | null;
  amountsVisible: boolean;
  seeds: KeywordSeedResult[];
  /** The seed overview call failed; the seeds' rows are unaffected. */
  overviewError?: { code: string; message: string };
  /**
   * The local volume calls of a city search failed: volume, CPC and
   * competition are empty, never the national values.
   */
  localVolumeError?: { code: string; message: string };
};

export type KeywordResearchSearchSummary = {
  cuid: string;
  seeds: string[];
  locationCode: number;
  languageCode: string;
  limit: number;
  source: KeywordResearchSource;
  clickstream: boolean;
  groupVariants: boolean;
  resultRows: number;
  /**
   * Total spent on this search, over every run of it: answers and billed
   * failures alike. Label it that way; it is not the price of one run. Null
   * while owners may not see amounts (`spend.ownersSeeAmounts` off).
   */
  costUsd: number | null;
  createdAt: string;
  lastOpenedAt: string;
  /** Latest moment all cached answers of this search are still valid; null when none is. */
  cachedUntil: string | null;
  /** Reopening the entry shows a stored result at no cost, also after `cachedUntil`. */
  viewable: boolean;
  /** Seeds that failed or have no answer left in the cache: a search for them costs again. */
  incompleteSeeds: string[];
};

export type SuggestedSeed = { keyword: string; source: "gsc" | "context" };

/** The tracked keyword filter of `filterRows` (names as in the list URLs). */
export type KeywordResearchFilter = {
  q?: string;
  exclude?: string;
  volumeMin?: number;
  volumeMax?: number;
  cpcMin?: number;
  cpcMax?: number;
  difficultyMin?: number;
  difficultyMax?: number;
  intent?: SearchIntent[];
};

export type KeywordResearchSortKey =
  "keyword" | "volume" | "cpc" | "competition" | "difficulty" | "intent";
