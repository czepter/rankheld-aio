import { DOMAIN_RESEARCH_PRICES } from "./domain-research-prices";

/**
 * Price and limits of the competitor discovery call, Labs `serp_competitors`
 * (RANKH-53).
 *
 * Checked 2026-12-12 on the provider's public pages, no API call:
 * - Price: https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api
 *   lists `/dataforseo_labs/google/*` /live" at "$0.012 + $0.00012" per task
 *   plus per item, "every Labs endpoint except those listed in Exceptions".
 *   `serp_competitors` is not an exception, so it costs what
 *   `DOMAIN_RESEARCH_PRICES` holds: one task plus every returned domain.
 * - Limits: https://docs.dataforseo.com/v3/dataforseo_labs/google/serp_competitors/live/
 *   `keywords` up to 200, `limit` default 100 and maximum 1000, `item_types`
 *   one or more of `organic`, `paid`, `featured_snippet`, `local_pack`,
 *   `filters` up to 8 conditions, `order_by` up to 3 rules. The page names no
 *   maximum length per keyword, no forbidden characters and no field to
 *   exclude domains, which is why exclusions are applied after the call.
 *
 * The limits were read through a summary of the pages and have not been
 * exercised against a live account (UNVERIFIED), like the field names in
 * `competitor-research-request.ts`. The estimate of a run is the full price of
 * the rows asked for: a wrong limit would surface as a provider error, never
 * as a wrong charge, because the ledger records what the provider reports.
 *
 * Prices change. Update `DOMAIN_RESEARCH_PRICES` and this date together.
 */
export const SERP_COMPETITORS_LIMITS = {
  /** UNVERIFIED: keywords one request may carry. Above the story's 100, so a search is never split. */
  maxKeywordsPerRequest: 200,
  /** UNVERIFIED: domains one request may return. */
  maxRowsPerRequest: 1000,
  /** Same line of the price list as the domain research calls. */
  taskUsd: DOMAIN_RESEARCH_PRICES.taskUsd,
  rowUsd: DOMAIN_RESEARCH_PRICES.rowUsd,
  asOf: "2026-12-12",
} as const;
