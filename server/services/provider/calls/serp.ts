import { componentLogger } from "#server/infra/logger";
import {
  DataForSeoSerpProvider,
  SERP_LIVE_PATH,
  applyGotoResolutions,
  buildPaaLiveBody,
  collectGotoUrls,
  parseSerpPayload,
} from "#server/workers/lib/serp/dataforseo";
import {
  PAA_CLICK_USD,
  SERP_COST_PRICES_AS_OF,
  SERP_LIVE_PAGE_USD,
  SERP_POISON_CHECK_PAGES,
} from "~~/shared/utils/serp-cost-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";
import {
  isSerpKeywordDevice,
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";

import { defineProviderCall } from "../calls";

import type { SerpResult } from "#server/workers/lib/serp/provider";

const log = componentLogger("providerCalls");

/** "People also ask" live lookup: one SERP page, questions opened by click. */
export type PaaLiveParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device?: SerpKeywordDevice;
  /** Questions Google is made to open, 0 to 4. */
  clickDepth: number;
};

type NormalizedPaaLiveParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  clickDepth: number;
};

/**
 * `de` stays `de`, `zh-TW` stays `zh-TW`. The provider's codes keep the case of
 * the region (`zh-TW`, `pt-BR`), so lower-casing the whole code made it unknown.
 * Input in any case is brought to that form: language lower, a two-letter
 * region upper, a four-letter script title-case.
 */
export function canonicalPaaLanguageCode(code: string): string {
  return code
    .trim()
    .split(/[-_]/)
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (part.length === 2) return part.toUpperCase();
      if (part.length === 4) {
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      }
      return part;
    })
    .join("-");
}

/** Google's redirect links name google.com as the source; resolving is free. */
async function resolveRedirects(payload: unknown): Promise<unknown> {
  const urls = collectGotoUrls(payload);
  if (urls.length === 0) return payload;
  const resolutions = await new DataForSeoSerpProvider().resolveGotoUrls(urls);
  return applyGotoResolutions(payload, resolutions).payload;
}

/**
 * `fetchPaaLive(ctx, params)`: the questions of a "people also ask" block, now.
 *
 * Price: Live mode bills one SERP page, the poisoned-SERP check adds one more,
 * and every opened question adds a click. All three prices are on the
 * provider's public price page (checked 2026-12-11, see serp-cost-prices.ts);
 * undelivered clicks are refunded, so the estimate is an upper bound and the
 * expected price equals it.
 */
export const fetchPaaLive = defineProviderCall<
  PaaLiveParams,
  NormalizedPaaLiveParams,
  SerpResult
>({
  provider: "dataforseo",
  endpoint: SERP_LIVE_PATH,
  // A failure before any billed answer can be tried once more.
  repeatable: true,
  // 40102 "no search results" is an answer: the page has no such block.
  acceptStatusCodes: [20000, 40102],
  normalize: (params) => ({
    keyword: normalizeSerpKeyword(params.keyword),
    locationCode: params.locationCode,
    languageCode: canonicalPaaLanguageCode(params.languageCode),
    device: isSerpKeywordDevice(params.device) ? params.device : "desktop",
    clickDepth: Math.min(4, Math.max(0, Math.trunc(params.clickDepth))),
  }),
  buildBody: (normalized) => buildPaaLiveBody(normalized),
  estimate: (normalized) => {
    const usd = roundUsd(
      (1 + SERP_POISON_CHECK_PAGES) * SERP_LIVE_PAGE_USD +
        normalized.clickDepth * PAA_CLICK_USD,
    );
    return {
      expectedUsd: usd,
      maxUsd: usd,
      units: 1,
      assumptions: [
        { key: "liveSerp" },
        { key: "paaClicks", params: { clicks: normalized.clickDepth } },
      ],
      pricesAsOf: SERP_COST_PRICES_AS_OF,
    };
  },
  refine: async (payload) => {
    try {
      return await resolveRedirects(payload);
    } catch (error) {
      // The questions are paid for; unresolved sources are better than none.
      log.warn({ err: error }, "could not resolve PAA source redirects");
      return payload;
    }
  },
  parse: (payload) => parseSerpPayload(payload),
});
