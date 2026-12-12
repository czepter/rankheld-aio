import {
  ADS_IDEAS_KEYWORDS_PER_CALL,
  ADS_LIVE_TASK_USD,
  ADS_VOLUME_KEYWORDS_PER_CALL,
  KEYWORD_RESEARCH_PRICES_AS_OF,
  LABS_MAX_ROWS_PER_CALL,
  LABS_OVERVIEW_KEYWORDS_PER_CALL,
} from "~~/shared/utils/serp-cost-prices";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import {
  ZERO_COST_ESTIMATE,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

import { ServiceError } from "#server/services/errors";
import { assertProviderConfigured } from "#server/services/provider/configured";
import { takeAdsLiveSlot } from "#server/services/provider/rate-limit";

import {
  defineProviderCall,
  type PeekFunction,
  type ProviderCallFunction,
} from "../calls";
import type { ProviderPeekOptions } from "../types";

import {
  adsAcceptsKeyword,
  keywordWithinLimits,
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
  return [
    ...new Set(keywords.map(normalizeSerpKeyword).filter((k) => k !== "")),
  ].sort();
}

/**
 * The keywords a batch call takes: normalised, the ones the provider refuses
 * left out, and never more than `max`. Too many is a caller bug, not something
 * to cut quietly (the price and the cache key would no longer match the
 * request), so it throws before anything is sent.
 */
function batchKeywords(
  keywords: readonly string[],
  accepts: (keyword: string) => boolean,
  max: number,
): string[] {
  const accepted = normalizedKeywordSet(keywords).filter(accepts);
  if (accepted.length > max) {
    throw new ServiceError(
      400,
      `At most ${max} keywords per request, got ${accepted.length}`,
      { code: "too_many_keywords" },
    );
  }
  return accepted;
}

/**
 * A batch call with nothing to ask is not sent (and not billed): it answers
 * with `empty`, cached and free. The gateway itself would send the request.
 */
function skipWhenEmpty<P, D>(
  call: ProviderCallFunction<P, D>,
  isEmpty: (params: P) => boolean,
  empty: D,
): ProviderCallFunction<P, D> {
  const run = (async (ctx, params, options) => {
    if (!isEmpty(params)) return call(ctx, params, options);
    return {
      data: empty,
      costUsd: 0,
      cached: true,
      fetchedAt: new Date(),
      ledgerEntryId: 0,
      answerKey: null,
    };
  }) as ProviderCallFunction<P, D>;
  run.estimate = async (ctx, params) =>
    isEmpty(params)
      ? {
          ...ZERO_COST_ESTIMATE,
          cached: true,
          pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
        }
      : call.estimate(ctx, params);
  run.blocked = async (ctx, params) =>
    isEmpty(params) ? false : call.blocked(ctx, params);
  run.peek = (async (ctx, params, options?: ProviderPeekOptions) => {
    if (!isEmpty(params)) {
      return options
        ? call.peek(ctx, params, options)
        : call.peek(ctx, params);
    }
    const now = new Date();
    return {
      data: empty,
      costUsd: 0,
      fetchedAt: now,
      expiresAt: new Date(
        now.getTime() + PROVIDER_FEATURES.keyword_research.ttlSeconds * 1000,
      ),
      answerKey: null,
      // Nothing was asked, so nothing can be old.
      ...(options ? { stale: false } : {}),
    };
  }) as PeekFunction<P, D>;
  return run;
}

function normalizeLabsList(params: LabsListParams): NormalizedLabsListParams {
  return {
    keyword: normalizeSerpKeyword(params.keyword),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim(),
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
    ...(clickstream ? [{ key: "clickstream" as const }] : []),
    ...(clickstream && unverifiedClickstream
      ? [{ key: "priceUnverified" as const }]
      : []),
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

/**
 * Shorter than the gateway's request lock (60 s): a request that times out
 * must be over before the lock of an identical request can expire.
 */
export const KEYWORD_RESEARCH_TIMEOUT_MS = 45_000;
const LABS_TIMEOUT_MS = KEYWORD_RESEARCH_TIMEOUT_MS;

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
      // No `order_by`: the provider's default for ideas is relevance, which is
      // the order a research table starts with.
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
    keywords: batchKeywords(
      params.keywords,
      keywordWithinLimits,
      LABS_OVERVIEW_KEYWORDS_PER_CALL,
    ),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim(),
    clickstream: params.clickstream === true,
  };
}

const fetchKeywordOverviewCall = defineProviderCall<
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

/**
 * Metrics for given keywords (`keyword_overview`): the seed card of research
 * and, for RANKH-50, the refresh of kept keywords. At most 700 keywords per
 * call (UNVERIFIED limit): more throws `too_many_keywords`, the caller batches.
 * Keywords over 80 characters or 10 words are left out, and a call with
 * nothing left is not sent.
 */
export const fetchKeywordOverview = skipWhenEmpty(
  fetchKeywordOverviewCall,
  (params) => normalizeOverview(params).keywords.length === 0,
  { rows: [], totalCount: 0 } satisfies KeywordListAnswer,
);

/**
 * A Google Ads live call takes one of the account's 12 requests per minute
 * before it is sent, whoever calls it (research, saved keywords, anything
 * later). The slot comes first: nothing is reserved or locked yet, so a refusal
 * leaves nothing behind. A cached answer takes no slot, and neither does a call
 * the gateway would refuse anyway (no credentials, not the caller's project,
 * worst case above the caller's maximum).
 */
function withAdsLiveSlot<P, D>(
  call: ProviderCallFunction<P, D>,
): ProviderCallFunction<P, D> {
  const run = (async (ctx, params, options) => {
    assertProviderConfigured();
    const cached =
      options?.cache !== "refresh" && (await call.peek(ctx, params)) !== null;
    if (!cached) {
      const estimate = await call.estimate(ctx, params);
      const refused =
        options?.maxCostUsd !== undefined &&
        estimate.maxUsd > options.maxCostUsd + 1e-9;
      if (!refused && estimate.maxUsd > 0) await takeAdsLiveSlot();
    }
    return call(ctx, params, options);
  }) as ProviderCallFunction<P, D>;
  run.estimate = call.estimate;
  run.peek = call.peek;
  run.blocked = call.blocked;
  return run;
}

function adsEstimate(): CostEstimate {
  return {
    expectedUsd: ADS_LIVE_TASK_USD,
    maxUsd: ADS_LIVE_TASK_USD,
    units: 1,
    assumptions: [{ key: "adsTask" }],
    pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
  };
}

const fetchAdsKeywordIdeasCall = defineProviderCall<
  AdsIdeasParams,
  { keyword: string; locationCode: number; languageCode: string },
  AdsKeywordRow[]
>({
  provider: "dataforseo",
  endpoint: ADS_KEYWORDS_FOR_KEYWORDS_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: (params) => {
    const keyword = normalizeSerpKeyword(params.keyword);
    if (!adsAcceptsKeyword(keyword)) {
      throw new ServiceError(
        422,
        "The data provider does not accept this keyword",
        { code: "keyword_not_supported" },
      );
    }
    return {
      keyword,
      locationCode: params.locationCode,
      languageCode: params.languageCode.trim(),
    };
  },
  buildBody: (n) => [
    {
      keywords: [n.keyword].slice(0, ADS_IDEAS_KEYWORDS_PER_CALL),
      location_code: n.locationCode,
      language_code: n.languageCode,
      // No `sort_by`: the default is relevance, the order research shows.
    },
  ],
  estimate: () => adsEstimate(),
  refine: async (payload) => trimAdsPayload(payload, ADS_IDEAS_KEEP_ROWS),
  parse: parseAdsKeywordList,
});

/** Ideas where the research data has no coverage (`keywords_for_keywords`, live). */
export const fetchAdsKeywordIdeas = withAdsLiveSlot(fetchAdsKeywordIdeasCall);

function normalizeAdsVolume(params: AdsVolumeParams): {
  keywords: string[];
  locationCode: number;
  languageCode: string;
} {
  return {
    keywords: batchKeywords(
      params.keywords,
      adsAcceptsKeyword,
      ADS_VOLUME_KEYWORDS_PER_CALL,
    ),
    locationCode: params.locationCode,
    languageCode: params.languageCode.trim(),
  };
}

const fetchAdsSearchVolumeCall = defineProviderCall<
  AdsVolumeParams,
  { keywords: string[]; locationCode: number; languageCode: string },
  AdsKeywordRow[]
>({
  provider: "dataforseo",
  endpoint: ADS_SEARCH_VOLUME_PATH,
  repeatable: false,
  timeoutMs: LABS_TIMEOUT_MS,
  normalize: normalizeAdsVolume,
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

/**
 * Volume, CPC and competition for given keywords in a market, also a city or
 * region (`search_volume`, live). One refused keyword fails the whole request
 * at the provider, so terms it would refuse (see `adsAcceptsKeyword`) are left
 * out here and get an empty cell. More than 1,000 keywords throws
 * `too_many_keywords`; a call with nothing left is not sent.
 */
export const fetchAdsSearchVolume = withAdsLiveSlot(
  skipWhenEmpty(
    fetchAdsSearchVolumeCall,
    (params) => normalizeAdsVolume(params).keywords.length === 0,
    [] as AdsKeywordRow[],
  ),
);
