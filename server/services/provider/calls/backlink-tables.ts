import { defineProviderCall } from "../calls";

import {
  parseBacklinkDomains,
  parseBacklinkLinks,
  parseBacklinkPages,
  type BacklinkDomainsAnswer,
  type BacklinkLinksAnswer,
  type BacklinkPagesAnswer,
} from "./backlink-tables-parse";
import {
  BACKLINKS_DOMAINS_PATH,
  BACKLINKS_LINKS_PATH,
  BACKLINKS_PAGES_PATH,
  buildBacklinkDomainsRequest,
  buildBacklinkLinksRequest,
  buildBacklinkPagesRequest,
  type BacklinkDomainsParams,
  type BacklinkDomainsRequest,
  type BacklinkLinksParams,
  type BacklinkLinksRequest,
  type BacklinkPagesParams,
  type BacklinkPagesRequest,
} from "./backlink-tables-request";
import { trimTablePayload } from "./backlink-tables-trim";
import { backlinkEstimate } from "./backlinks-price";

/**
 * The paid calls of the backlink tables (RANKH-55): single links, referring
 * domains and the pages of a domain with their links. Nothing else sends these
 * requests. Price: `BACKLINK_PRICES` ($0.024 per task + $0.000036 per row, one
 * line for every `/backlinks/*` endpoint, checked 2026-12-12); the estimate
 * is the price of the rows asked for (`limit`), which a billed answer never
 * exceeds and a short last page undercuts.
 *
 * Feature key `backlinks` (6 h cache, `adhoc`). One page of one filter and sort
 * combination is one request and one cache row; a block of "Alle laden" that
 * continues with a `search_after_token` is its own row, so a chain of blocks is
 * read from the cache one by one.
 *
 * `repeatable: false` on every call (the story says `true`; the owner decided
 * otherwise): a request that was billed and failed, or timed out, is never sent
 * a second time by the gateway. `refine` trims the answer to the fields of a
 * row before it is stored (see `backlink-tables-trim.ts`).
 *
 * The pages come from `domain_pages`, not `domain_pages_summary` (the story's
 * endpoint): only `domain_pages` carries the HTTP status of the page, which the
 * "Nur defekte Seiten" filter, the status column and the fix list need.
 */

/** Below the 60 s lock of an identical request in the gateway. */
const TIMEOUT_MS = 45_000;

/** 40102 "no search results" is an answer (nothing is known), not a failure. */
const ACCEPTED_STATUS_CODES = [20000, 40102] as const;

export const fetchBacklinkLinks = defineProviderCall<
  BacklinkLinksParams,
  BacklinkLinksRequest,
  BacklinkLinksAnswer
>({
  provider: "dataforseo",
  endpoint: BACKLINKS_LINKS_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  acceptStatusCodes: ACCEPTED_STATUS_CODES,
  normalize: buildBacklinkLinksRequest,
  buildBody: (request) => [request],
  estimate: (request) => backlinkEstimate(request.limit),
  refine: async (payload) => trimTablePayload(payload, "links"),
  parse: parseBacklinkLinks,
});

export const fetchBacklinkDomains = defineProviderCall<
  BacklinkDomainsParams,
  BacklinkDomainsRequest,
  BacklinkDomainsAnswer
>({
  provider: "dataforseo",
  endpoint: BACKLINKS_DOMAINS_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  acceptStatusCodes: ACCEPTED_STATUS_CODES,
  normalize: buildBacklinkDomainsRequest,
  buildBody: (request) => [request],
  estimate: (request) => backlinkEstimate(request.limit),
  refine: async (payload) => trimTablePayload(payload, "referring_domains"),
  parse: parseBacklinkDomains,
});

export const fetchBacklinkPages = defineProviderCall<
  BacklinkPagesParams,
  BacklinkPagesRequest,
  BacklinkPagesAnswer
>({
  provider: "dataforseo",
  endpoint: BACKLINKS_PAGES_PATH,
  repeatable: false,
  timeoutMs: TIMEOUT_MS,
  acceptStatusCodes: ACCEPTED_STATUS_CODES,
  normalize: buildBacklinkPagesRequest,
  buildBody: (request) => [request],
  estimate: (request) => backlinkEstimate(request.limit),
  refine: async (payload) => trimTablePayload(payload, "pages"),
  parse: parseBacklinkPages,
});
