import type { CostAssumption } from "../utils/cost-estimate";
import type { DomainMarket } from "./domain-research";

/**
 * Competitor discovery and keyword gap (RANKH-53): the shapes of both services,
 * shared by the routes, the exports and the page that comes later.
 *
 * Two rules run through every amount in here. An amount is a number only when
 * the owner may see it (`spend.ownersSeeAmounts`); otherwise it is `null`, and
 * `amountsVisible` says why. And an amount is what the project was charged for
 * the run, failed calls included, the same figure the ledger holds.
 */

/** A figure only the owners who may see amounts get. */
export type OwnerAmount = number | null;

export type ResearchErrorInfo = { code: string; message: string };

/** The estimate of a run: no provider call, no write. */
export type ResearchEstimate = {
  /** Null when the owners may not see amounts. */
  expectedUsd: OwnerAmount;
  maxUsd: OwnerAmount;
  /** Provider requests the run would send; 0 when the cache answers all. */
  units: number;
  assumptions: CostAssumption[];
  pricesAsOf: string | null;
  /** Every answer is in the cache: running costs nothing. */
  cached: boolean;
  amountsVisible: boolean;
};

// ---------------------------------------------------------------- discovery

export const DISCOVERY_RESULT_TYPES = [
  "organic",
  "paid",
  "featured_snippet",
  "local_pack",
] as const;
export type DiscoveryResultType = (typeof DISCOVERY_RESULT_TYPES)[number];

/** Organic and local pack, as the story asks. */
export const DEFAULT_DISCOVERY_RESULT_TYPES: readonly DiscoveryResultType[] = [
  "organic",
  "local_pack",
];

export const DISCOVERY_MAX_KEYWORDS = 100;
export const DISCOVERY_MAX_KEYWORD_LENGTH = 200;
export const DISCOVERY_MAX_EXCLUDED_DOMAINS = 50;
/** Domains the provider is asked for. */
export const DISCOVERY_DOMAIN_LIMIT = 100;

export type DiscoveryInput = {
  keywords: string[] | string;
  locationCode?: number;
  languageCode?: string;
  resultTypes?: DiscoveryResultType[];
  excludeDomains?: string[];
  /** Hide the 14 known directories and platforms. Default true. */
  useBlocklist?: boolean;
};

/** `own` and `tracked` have no add action, `declined` stays declined. */
export type DiscoveredDomainStatus = "own" | "tracked" | "declined" | "new";

export type DiscoveredDomain = {
  domain: string;
  /** The provider's estimate for these keywords. Not the visibility of the competitor board. */
  providerVisibility: number | null;
  estimatedTraffic: number | null;
  avgPosition: number | null;
  /** Of the `keywordsUsed` entered. */
  sharedKeywords: number | null;
  status: DiscoveredDomainStatus;
  /**
   * The competitor on the board this domain is a subdomain of: the row stays its
   * own, but it is part of a competitor the project already follows. Null otherwise.
   */
  trackedParent: string | null;
  /** A directory, marketplace or platform: a mark for the page, never a reason to drop the row. */
  generalSite: boolean;
};

export type DiscoveryResult = {
  market: DomainMarket;
  /** The normalised keywords the search used, in the order sent. */
  keywordsUsed: string[];
  resultTypes: DiscoveryResultType[];
  /** Own, tracked, declined and new rows, sorted by shared keywords, then visibility. */
  domains: DiscoveredDomain[];
  hiddenByBlocklist: number;
  hiddenByExclusion: number;
  /** The domains the provider found before anything was hidden or merged; null when it gave none. */
  providerTotal: number | null;
  /** What the cost covers: 0 for an answer from the cache. */
  costUsd: OwnerAmount;
  amountsVisible: boolean;
  cached: boolean;
  fetchedAt: string;
  /** The answer is past its cache time: searching again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type DiscoveryOpened =
  | { expired: false; result: DiscoveryResult }
  | { expired: true; search: { cuid: string }; estimate: ResearchEstimate };

export type AddCompetitorSkipReason =
  "own" | "declined" | "already_tracked" | "limit_reached" | "invalid";

export type AddDiscoveredResult = {
  added: { domain: string; id: string }[];
  skipped: { domain: string; reason: AddCompetitorSkipReason }[];
  limit: number;
};

// ---------------------------------------------------------------------- gap

export const GAP_ROWS_PER_DOMAIN = [1000, 3000] as const;
export type GapRowsPerDomain = (typeof GAP_ROWS_PER_DOMAIN)[number];
export const GAP_MAX_COMPETITORS = 3;
/**
 * Rows one provider request carries. The provider would take 1,000, but a
 * documented item averages 3.9 KB, so a block of 1,000 comes close to the 5 MB
 * the response cache stores: above it a block is paid but neither reopenable
 * nor exportable. 500 rows stay far below.
 */
export const GAP_BLOCK_ROWS = 500;
export const GAP_MAX_BRAND_TERMS = 20;

/** What the page shows of a result; stored with the search, never part of its identity. */
export const GAP_SORT_KEYS = [
  "volume",
  "difficulty",
  "bestCompetitorRank",
  "ownRank",
  "keyword",
] as const;
export type GapSortKey = (typeof GAP_SORT_KEYS)[number];

export type GapRange = { min?: number; max?: number };

export type GapFilter = {
  /** Comma separated; a keyword must contain every term. */
  q?: string;
  /** Comma separated; a keyword containing one of them is hidden. */
  exclude?: string;
  volume?: GapRange;
  difficulty?: GapRange;
  ownRank?: GapRange;
  bestCompetitorRank?: GapRange;
  /**
   * Brand terms: a keyword containing one is hidden, and so is every row the
   * project's rules call brand. Rows with a "not brand" exception stay. At
   * most 20.
   */
  brandTerms?: string[];
  /** Hide the rows whose state is not certain (and the rows without a state). */
  hideUncertain?: boolean;
};

export type GapViewState = {
  tab?: GapView;
  sort?: GapSortKey;
  direction?: "asc" | "desc";
  filter?: GapFilter;
};

export type GapInput = {
  competitors: string[];
  locationCode?: number;
  languageCode?: string;
  rowsPerDomain?: number;
  /** The view to store with the search, so reopening shows the same table. */
  view?: GapViewState;
};

/** What a keyword is to the own site, judged against the competitors. */
export type GapState = "missing" | "shared" | "own_only";
export const GAP_VIEWS = ["missing", "weak", "shared", "own_only"] as const;
export type GapView = (typeof GAP_VIEWS)[number];

/** Where the own rank of a row comes from: the loaded provider rows or Search Console. */
export type GapOwnSource = "provider" | "gsc";

export type GapDomainRank = {
  rank: number | null;
  url: string | null;
  estimatedTraffic: number | null;
};

export type GapGscFigures = {
  impressions: number;
  clicks: number;
  /** Impression-weighted average position. */
  position: number | null;
};

export type GapRow = {
  keyword: string;
  normalizedKeyword: string;
  volume: number | null;
  difficulty: number | null;
  cpc: number | null;
  /** Null when the own list is unavailable: nothing can be said about the own site. */
  state: GapState | null;
  /** A `shared` row where a competitor is clearly ahead. */
  weak: boolean;
  /**
   * The state cannot change if more rows were loaded. False when it rests on a
   * keyword being absent from a list that is truncated or partial, and for a row
   * without a state.
   */
  certain: boolean;
  ownSource: GapOwnSource | null;
  /** Rank in the loaded provider rows; null when the own site is not in them or the rank is unknown. */
  ownRank: number | null;
  ownUrl: string | null;
  ownEstimatedTraffic: number | null;
  /** One entry per compared competitor, in the order requested; null = not in the loaded rows. */
  competitors: (GapDomainRank | null)[];
  bestCompetitorRank: number | null;
  gsc: GapGscFigures | null;
  tracked: boolean;
  saved: boolean;
  /**
   * What the project's brand rules say about the keyword, in their own mode:
   * "brand" is hidden whenever brand terms are hidden, "exception" (a "not
   * brand" rule) is never hidden by them. Absent: neither.
   */
  brand?: "brand" | "exception";
};

export type GapDomainStatus =
  /** Every block asked for is loaded. */
  | "complete"
  /** Some blocks are loaded, others failed or were not started. */
  | "partial"
  /** Nothing is loaded. */
  | "failed"
  /** Nothing is loaded and nothing was asked: a run stopped before this domain. */
  | "not_loaded";

export type GapDomainInfo = {
  /** The host as compared, `www.` removed. */
  domain: string;
  role: "own" | "competitor";
  status: GapDomainStatus;
  loadedRows: number;
  /** Rows the provider has for this domain in the market; null when it did not say. */
  totalRows: number | null;
  /** More rows exist than are loaded. */
  truncated: boolean;
  /** Blocks of this domain that are not loaded and would be needed to finish. */
  missingBlocks: number;
  /** The oldest of this domain's loaded blocks; null without one. */
  fetchedAt: string | null;
  /** A loaded block is past its cache time: running again pays for it. */
  stale: boolean;
  error?: ResearchErrorInfo;
};

export type GapGscWindow = { from: string; to: string };

export type GapCounts = Record<GapView, number>;

export type GapResult = {
  market: DomainMarket;
  rowsPerDomain: GapRowsPerDomain;
  domains: GapDomainInfo[];
  rows: GapRow[];
  /** Counts per tab, certain and uncertain together; "weak" is a subset of "shared". */
  counts: GapCounts;
  /** Of `counts`, the rows whose state rests on a list that is truncated or partial. */
  uncertainCounts: GapCounts;
  /** Rows without a state: the own list or a competitor list needed for it is not loaded. */
  undecided: number;
  /**
   * Every domain is complete and its blocks come from one fetch. A reopened
   * result that joins older and newer blocks is not complete, and what rests
   * on a keyword being absent from such a list is uncertain.
   */
  complete: boolean;
  /** Domains with something missing, with the reason; the rest stays usable. */
  missing: { domain: string; reason: "failed" | "partial" | "not_loaded" }[];
  /** Search Console is connected and has stored data. */
  gscConnected: boolean;
  gscWindow: GapGscWindow | null;
  /**
   * Brand terms to hide by default: the project's own names and "contains"
   * rules, and the first label of each compared domain. Rules that do not mean
   * "contains" are not listed; `GapRow.brand` carries them.
   */
  suggestedBrandTerms: string[];
  /** The table the user last looked at, as stored with the search; null for a new one. */
  view: GapViewState | null;
  costUsd: OwnerAmount;
  amountsVisible: boolean;
  /** Nothing was fetched from the provider by this call. */
  cached: boolean;
  /** The oldest of all loaded blocks; each domain carries its own. */
  fetchedAt: string | null;
  /** Some loaded block is past its cache time. */
  stale: boolean;
  searchCuid: string | null;
};

export type GapEstimate = ResearchEstimate & {
  domains: {
    domain: string;
    role: "own" | "competitor";
    /** Blocks the run needs, and how many of them the cache holds. */
    blocks: number;
    cachedBlocks: number;
    /** The number of blocks is a worst case: the first block is not cached, so the total is unknown. */
    blocksUncertain: boolean;
  }[];
};

export type GapOpened =
  | { expired: false; result: GapResult; estimate: GapEstimate | null }
  | { expired: true; search: { cuid: string }; estimate: GapEstimate };
