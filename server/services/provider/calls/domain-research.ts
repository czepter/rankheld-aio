import { defineProviderCall } from "../calls";

import { domainResearchEstimate } from "./domain-research-price";

import {
  parseDomainOverview,
  parseRankedKeywords,
  parseRelevantPages,
  type DomainOverviewAnswer,
  type RankedKeywordsAnswer,
  type RelevantPagesAnswer,
} from "./domain-research-parse";
import {
  buildDomainOverviewRequest,
  buildRankedKeywordsRequest,
  buildRelevantPagesRequest,
  type DomainOverviewParams,
  type LabsRequest,
  type RankedKeywordsParams,
  type RelevantPagesParams,
} from "./domain-research-request";

/**
 * The paid calls of domain research (RANKH-52). Nothing else sends these
 * requests. Price: `DOMAIN_RESEARCH_PRICES` (`domain-research-price.ts`, $0.012 per task + $0.00012 per
 * row, checked 2026-12-11). Request field names are the provider's documented
 * names and have not been exercised against a live account (UNVERIFIED), see
 * `domain-research-request.ts`.
 *
 * Feature key `domain_research` (12 h cache, `adhoc`). One page of one filter
 * and sort combination is one request and one cache row.
 *
 * `repeatable: false` for now: the gateway's repeat handling is being fixed;
 * switch to `true` when it has landed (the story asks for it).
 */

const LABS_BASE = "/v3/dataforseo_labs/google";
export const DOMAIN_RANK_OVERVIEW_PATH = `${LABS_BASE}/domain_rank_overview/live`;
export const RANKED_KEYWORDS_PATH = `${LABS_BASE}/ranked_keywords/live`;
export const RELEVANT_PAGES_PATH = `${LABS_BASE}/relevant_pages/live`;

/**
 * Shorter than the 60 s lock the gateway holds on a request: after a timeout
 * the lock must still be there to be released, or a parallel duplicate could
 * pay for the same request again.
 */
export const DOMAIN_CALL_TIMEOUT_MS = 45_000;

/** Totals of a host with all its subdomains (`domain_rank_overview`). */
export const fetchDomainRankOverview = defineProviderCall<
  DomainOverviewParams,
  ReturnType<typeof buildDomainOverviewRequest>,
  DomainOverviewAnswer
>({
  provider: "dataforseo",
  endpoint: DOMAIN_RANK_OVERVIEW_PATH,
  repeatable: false,
  timeoutMs: DOMAIN_CALL_TIMEOUT_MS,
  normalize: buildDomainOverviewRequest,
  buildBody: (request) => [request],
  estimate: (request) => domainResearchEstimate(request.limit),
  parse: parseDomainOverview,
});

/**
 * One page of the keywords a target ranks for (`ranked_keywords`), sorted and
 * filtered at the provider. RANKH-53 reuses it for the keyword gap.
 */
export const fetchRankedKeywords = defineProviderCall<
  RankedKeywordsParams,
  LabsRequest,
  RankedKeywordsAnswer
>({
  provider: "dataforseo",
  endpoint: RANKED_KEYWORDS_PATH,
  repeatable: false,
  timeoutMs: DOMAIN_CALL_TIMEOUT_MS,
  normalize: buildRankedKeywordsRequest,
  buildBody: (request) => [request],
  estimate: (request) => domainResearchEstimate(request.limit),
  parse: parseRankedKeywords,
});

/** One page of the pages of a target with organic traffic (`relevant_pages`). */
export const fetchRelevantPages = defineProviderCall<
  RelevantPagesParams,
  LabsRequest,
  RelevantPagesAnswer
>({
  provider: "dataforseo",
  endpoint: RELEVANT_PAGES_PATH,
  repeatable: false,
  timeoutMs: DOMAIN_CALL_TIMEOUT_MS,
  normalize: buildRelevantPagesRequest,
  buildBody: (request) => [request],
  estimate: (request) => domainResearchEstimate(request.limit),
  parse: parseRelevantPages,
});
