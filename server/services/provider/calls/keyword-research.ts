import {
  ADS_IDEAS_KEYWORDS_PER_CALL,
  ADS_LIVE_TASK_USD,
  ADS_VOLUME_KEYWORDS_PER_CALL,
  KEYWORD_RESEARCH_PRICES_AS_OF,
  LABS_MAX_ROWS_PER_CALL,
  LABS_OVERVIEW_KEYWORDS_PER_CALL,
} from "~~/shared/utils/serp-cost-prices";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";

import { defineProviderCall } from "../calls";

import {
  adsAcceptsKeyword,
  labsPriceUsd,
} from "./keyword-research-price";
import {
  parseAdsKeywordList,
  parseLabsKeywordList,
  trimAdsPayload,
  type AdsKeywordRow,
  type KeywordListAnswer,
} from "./keyword-research-parse";

/**
 * The paid calls of keyword research (RANKH-49). Nothing else sends these
 * requests. Prices: `shared/utils/serp-cost-prices.ts`, checked 2026-12-11
 * (Labs $0.012 per task + $0.00012 per row, clickstream doubles it; Google Ads
 * live $0.09 per task). Request field names are the provider's documented
 * names and have not been exercised against a live account (UNVERIFIED): a
 * rename would surface as an empty result or a `provider_failed`, never as a
 * wrong charge, because the ledger records what the provider reports.
 *
 * Feature key `keyword_research` (24 h cache, `adhoc`). One call per seed and
 * source, so every seed has its own cache entry and ledger entry.
 */

export const LABS_BASE = "/v3/dataforseo_labs/google";
export const KEYWORD_SUGGESTIONS_PATH = `${LABS_BASE}/keyword_suggestions/live`;
export const KEYWORD_IDEAS_PATH = `${LABS_BASE}/keyword_ideas/live`;
export const RELATED_KEYWORDS_PATH = `${LABS_BASE}/related_keywords/live`;
export const KEYWORD_OVERVIEW_PATH = `${LABS_BASE}/keyword_overview/live`;
export const ADS_KEYWORDS_FOR_KEYWORDS_PATH =
  "/v3/keywords_data/google_ads/keywords_for_keywords/live";
export const ADS_SEARCH_VOLUME_PATH =
  "/v3/keywords_data/google_ads/search_volume/live";

/** Depth of the related-keywords call; each level expands the one before. */
export const RELATED_KEYWORDS_DEPTH = 3;

/** Rows of a Google Ads ideas answer that stay in the cache. */
export const ADS_IDEAS_KEEP_ROWS = 1000;

export type LabsListParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  /** Rows to ask for, 1 to 1000. */
  limit: number;
  clickstream?: boolean;
};

type NormalizedLabsListParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  limit: number;
  clickstream: boolean;
};

export type LabsOverviewParams = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  clickstream?: boolean;
};

type NormalizedLabsOverviewParams = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  clickstream: boolean;
};

export type AdsIdeasParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
};

export type AdsVolumeParams = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
};

/** Sorted and distinct, so the same set of keywords is one cache entry. */
function normalizedKeywordSet(keywords: readonly string[]): string[] {
  return [...new Set(keywords.map(normalizeSerpKeyword).filter((k) => k !== ""))].sort();
}

function normalizeLabsList(params: LabsListParams): NormalizedLabsListParams {
  return {
    keyword: normalizeSerpKeyword(params.keyword),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim().toLowerCase(),
    limit: Math.min(
      LABS_MAX_ROWS_PER_CALL,
      Math.max(1, Math.trunc(params.limit)),
    ),
    clickstream: params.clickstream === true,
  };
}

function labsAssumptions(
  rows: number,
  clickstream: boolean,
  unverifiedClickstream: boolean,
): CostEstimate["assumptions"] {
  return [
    { key: "labsRows", params: { rows } },
    ...(clickstream ? [{ key: "clickstream" }] : []),
    ...(clickstream && unverifiedClickstream ? [{ key: "priceUnverified" }] : []),
  ];
}

function labsEstimate(
  rows: number,
  clickstream: boolean,
  unverifiedClickstream = false,
): CostEstimate {
  const usd = labsPriceUsd(rows, clickstream);
  return {
    expectedUsd: usd,
    maxUsd: usd,
    units: 1,
    assumptions: labsAssumptions(rows, clickstream, unverifiedClickstream),
    pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
  };
}

const LABS_TIMEOUT_MS = 60_000;

/** Terms that contain the seed's words (`keyword_suggestions`). */
export const fetchKeywordSuggestions = defineProviderCall<
  LabsListParams,
  NormalizedLabsListParams,
  KeywordListAnswer
>({
  provider: "dataforseo",
  endpoint: KEYWORD_SUGGESTIONS_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: normalizeLabsList,
  buildBody: (n) => [
    {
      keyword: n.keyword,
      location_code: n.locationCode,
      language_code: n.languageCode,
      limit: n.limit,
      include_seed_keyword: false,
      include_serp_info: false,
      ...(n.clickstream ? { include_clickstream_data: true } : {}),
      order_by: ["keyword_info.search_volume,desc"],
    },
  ],
  estimate: (n) => labsEstimate(n.limit, n.clickstream),
  parse: parseLabsKeywordList,
});

/** Category ideas for the seed (`keyword_ideas`). */
export const fetchKeywordIdeas = defineProviderCall<
  LabsListParams,
  NormalizedLabsListParams,
  KeywordListAnswer
>({
  provider: "dataforseo",
  endpoint: KEYWORD_IDEAS_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: normalizeLabsList,
  buildBody: (n) => [
    {
      keywords: [n.keyword],
      location_code: n.locationCode,
      language_code: n.languageCode,
      limit: n.limit,
      include_serp_info: false,
      ...(n.clickstream ? { include_clickstream_data: true } : {}),
      order_by: ["keyword_info.search_volume,desc"],
    },
  ],
  estimate: (n) => labsEstimate(n.limit, n.clickstream),
  parse: parseLabsKeywordList,
});

/** Related searches, depth 3 (`related_keywords`). */
export const fetchRelatedKeywords = defineProviderCall<
  LabsListParams,
  NormalizedLabsListParams,
  KeywordListAnswer
>({
  provider: "dataforseo",
  endpoint: RELATED_KEYWORDS_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: normalizeLabsList,
  buildBody: (n) => [
    {
      keyword: n.keyword,
      location_code: n.locationCode,
      language_code: n.languageCode,
      depth: RELATED_KEYWORDS_DEPTH,
      limit: n.limit,
      include_seed_keyword: false,
      include_serp_info: false,
      ...(n.clickstream ? { include_clickstream_data: true } : {}),
      order_by: ["keyword_data.keyword_info.search_volume,desc"],
    },
  ],
  // Clickstream on related_keywords is documented as a parameter, but the
  // doubled price is only stated for the other endpoints: say so.
  estimate: (n) => labsEstimate(n.limit, n.clickstream, true),
  parse: parseLabsKeywordList,
});

function normalizeOverview(
  params: LabsOverviewParams,
): NormalizedLabsOverviewParams {
  return {
    keywords: normalizedKeywordSet(params.keywords).slice(
      0,
      LABS_OVERVIEW_KEYWORDS_PER_CALL,
    ),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim().toLowerCase(),
    clickstream: params.clickstream === true,
  };
}

/**
 * Metrics for given keywords (`keyword_overview`): the seed card of research
 * and, for RANKH-50, the refresh of kept keywords. At most 700 keywords per
 * call (UNVERIFIED limit); the caller batches.
 */
export const fetchKeywordOverview = defineProviderCall<
  LabsOverviewParams,
  NormalizedLabsOverviewParams,
  KeywordListAnswer
>({
  provider: "dataforseo",
  endpoint: KEYWORD_OVERVIEW_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: normalizeOverview,
  buildBody: (n) => [
    {
      keywords: n.keywords,
      location_code: n.locationCode,
      language_code: n.languageCode,
      include_serp_info: false,
      ...(n.clickstream ? { include_clickstream_data: true } : {}),
    },
  ],
  estimate: (n) => labsEstimate(n.keywords.length, n.clickstream),
  parse: parseLabsKeywordList,
});

function adsEstimate(): CostEstimate {
  return {
    expectedUsd: ADS_LIVE_TASK_USD,
    maxUsd: ADS_LIVE_TASK_USD,
    units: 1,
    assumptions: [{ key: "adsTask" }],
    pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
  };
}

/** Ideas where the research data has no coverage (`keywords_for_keywords`, live). */
export const fetchAdsKeywordIdeas = defineProviderCall<
  AdsIdeasParams,
  { keyword: string; locationCode: number; languageCode: string },
  AdsKeywordRow[]
>({
  provider: "dataforseo",
  endpoint: ADS_KEYWORDS_FOR_KEYWORDS_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: (params) => ({
    keyword: normalizeSerpKeyword(params.keyword),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim().toLowerCase(),
  }),
  buildBody: (n) => [
    {
      keywords: [n.keyword].slice(0, ADS_IDEAS_KEYWORDS_PER_CALL),
      location_code: n.locationCode,
      language_code: n.languageCode,
      sort_by: "search_volume",
    },
  ],
  estimate: () => adsEstimate(),
  refine: async (payload) => trimAdsPayload(payload, ADS_IDEAS_KEEP_ROWS),
  parse: parseAdsKeywordList,
});

/**
 * Volume, CPC and competition for given keywords in a market, also a city or
 * region (`search_volume`, live). Terms the endpoint refuses (over 80
 * characters or 10 words) are left out; they get an empty local cell.
 */
export const fetchAdsSearchVolume = defineProviderCall<
  AdsVolumeParams,
  { keywords: string[]; locationCode: number; languageCode: string },
  AdsKeywordRow[]
>({
  provider: "dataforseo",
  endpoint: ADS_SEARCH_VOLUME_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: (params) => ({
    keywords: normalizedKeywordSet(params.keywords)
      .filter(adsAcceptsKeyword)
      .slice(0, ADS_VOLUME_KEYWORDS_PER_CALL),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim().toLowerCase(),
  }),
  buildBody: (n) => [
    {
      keywords: n.keywords,
      location_code: n.locationCode,
      language_code: n.languageCode,
    },
  ],
  estimate: () => adsEstimate(),
  parse: parseAdsKeywordList,
});

