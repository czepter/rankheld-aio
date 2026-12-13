import type { ResearchScope } from "../utils/research-target";
import type { KeywordResearchCoverage } from "./keyword-research";

/** Rows per page of the paid tables. */
export const DOMAIN_PAGE_SIZES = [50, 100, 200] as const;
export type DomainPageSize = (typeof DOMAIN_PAGE_SIZES)[number];

export const DOMAIN_KEYWORD_SORT_KEYS = [
  "traffic",
  "rank",
  "volume",
  "difficulty",
  "cpc",
] as const;
export type DomainKeywordSortKey = (typeof DOMAIN_KEYWORD_SORT_KEYS)[number];

export const DOMAIN_PAGE_SORT_KEYS = ["traffic", "keywordCount"] as const;
export type DomainPageSortKey = (typeof DOMAIN_PAGE_SORT_KEYS)[number];

export type SortDirection = "asc" | "desc";

export type DomainSort<K extends string> = { key: K; dir: SortDirection };

/** A bound left out is open. A bound of 0 is a real bound. */
export type NumberRange = { min?: number; max?: number };

export type DomainKeywordFilters = {
  /** A keyword must contain every term. */
  include?: string[];
  /** A keyword must contain none of the terms. */
  exclude?: string[];
  traffic?: NumberRange;
  volume?: NumberRange;
  cpc?: NumberRange;
  difficulty?: NumberRange;
  rank?: NumberRange;
};

export type DomainPageFilters = {
  traffic?: NumberRange;
  keywordCount?: NumberRange;
};

/** Where a domain search looks: a market and what is looked up. */
export type DomainMarketInput = {
  locationCode?: number;
  languageCode?: string;
};

export type DomainTargetInput = {
  target: string;
  scope?: ResearchScope;
};

export type DomainEstimateKind = "overview" | "keywords" | "pages";

export type DomainKeywordRow = {
  keyword: string;
  rank: number | null;
  volume: number | null;
  /** Estimated monthly organic visits from this keyword. */
  estimatedTraffic: number | null;
  cpc: number | null;
  rankingUrl: string | null;
  difficulty: number | null;
  tracked: boolean;
  saved: boolean;
};

export type DomainPageRow = {
  url: string;
  estimatedTraffic: number | null;
  keywordCount: number | null;
};

export type DomainTargetSummary = {
  host: string;
  path: string;
  scope: ResearchScope;
  display: string;
};

/** The market a search ran in. The provider's research data is per country. */
export type DomainMarket = {
  locationCode: number;
  locationName: string | null;
  languageCode: string;
  /** The country the numbers come from; differs from `locationCode` for a city or region. */
  nationalLocationCode: number;
  nationalLocationName: string | null;
  isLocal: boolean;
  /** `full` when the provider's research data covers country and language. */
  coverage: KeywordResearchCoverage;
};

export type DomainOverviewResult = {
  target: DomainTargetSummary;
  market: DomainMarket;
  /** Totals always cover the host with all its subdomains. */
  totalsScope: "subdomains";
  estimatedTraffic: number | null;
  organicKeywords: number | null;
  hasData: boolean;
  /** The target lies on the project's own domain: measured data exists. */
  isOwnDomain: boolean;
  /** The target host is already on the project's competitor board. */
  isCompetitor: boolean;
  /** Null while owners may not see amounts. */
  costUsd: number | null;
  amountsVisible: boolean;
  cached: boolean;
  fetchedAt: string;
  /** The answer is past its cache time: asking again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type DomainPageAnswer<Row> = {
  target: DomainTargetSummary;
  market: DomainMarket;
  rows: Row[];
  /** Rows that match the filter in total, as the provider counts them. */
  total: number;
  page: number;
  pageSize: DomainPageSize;
  /** Null while owners may not see amounts. */
  costUsd: number | null;
  amountsVisible: boolean;
  cached: boolean;
  /** When this page was fetched; every page keeps its own date. */
  fetchedAt: string;
  /** This page is past its cache time: loading it again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type DomainKeywordsResult = DomainPageAnswer<DomainKeywordRow>;
export type DomainPagesResult = DomainPageAnswer<DomainPageRow>;

/**
 * What the history keeps of a view: the table last shown with its sort,
 * filters and page size. Outside the identity of the search, so reopening
 * shows exactly what was paid for (the same request is a cache hit).
 */
export type DomainSearchView = {
  tab: DomainEstimateKind;
  sort?: DomainSort<string>;
  filters?: DomainKeywordFilters | DomainPageFilters;
  search?: string;
  pageSize?: DomainPageSize;
};

/** `params` of a history entry of kind `domain`. */
export type DomainSearchParams = {
  target: { host: string; path: string; scope: ResearchScope };
  locationCode: number;
  languageCode: string;
  view: DomainSearchView;
};
