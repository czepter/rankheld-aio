import { SERP_COMPETITORS_LIMITS } from "~~/shared/utils/competitor-research-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

import { defineProviderCall } from "../calls";

import {
  parseSerpCompetitors,
  type SerpCompetitorsAnswer,
} from "./competitor-research-parse";
import {
  buildSerpCompetitorsRequest,
  type SerpCompetitorsParams,
  type SerpCompetitorsRequest,
} from "./competitor-research-request";

/**
 * The paid call of competitor discovery (RANKH-53): who ranks for a set of
 * keywords. Nothing else sends this request. Price:
 * `SERP_COMPETITORS_LIMITS` (`shared/utils/competitor-research-prices.ts`,
 * $0.012 per task + $0.00012 per returned domain, checked 2026-12-12). Field
 * names are the provider's documented names and have not been exercised
 * against a live account (UNVERIFIED), see `competitor-research-request.ts`.
 *
 * Feature key `competitor_research` (12 h cache, `adhoc`). One keyword list in
 * one market with one set of result types is one request and one cache row;
 * excluded domains and the directory block list are applied after the call, so
 * changing them costs nothing.
 *
 * `repeatable: false`: a repeat after a failure could bill twice. 45 s timeout:
 * shorter than the 60 s lock that makes parallel duplicates one call.
 */

export const SERP_COMPETITORS_PATH =
  "/v3/dataforseo_labs/google/serp_competitors/live";

const TIMEOUT_MS = 45_000;

export const fetchSerpCompetitors = defineProviderCall<
  SerpCompetitorsParams,
  SerpCompetitorsRequest,
  SerpCompetitorsAnswer
>({
  provider: "dataforseo",
  endpoint: SERP_COMPETITORS_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  normalize: buildSerpCompetitorsRequest,
  buildBody: (request) => [request],
  estimate: (request) => {
    // The rows are asked for, not known, so the expected price is the full
    // limit and the worst case is the same: a billed answer is not retried.
    const usd = roundUsd(
      SERP_COMPETITORS_LIMITS.taskUsd +
        SERP_COMPETITORS_LIMITS.rowUsd * request.limit,
    );
    return {
      expectedUsd: usd,
      maxUsd: usd,
      units: 1,
      assumptions: [{ key: "labsRows", params: { rows: request.limit } }],
      pricesAsOf: SERP_COMPETITORS_LIMITS.asOf,
    };
  },
  parse: parseSerpCompetitors,
});
