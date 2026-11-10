/**
 * The single place for DataForSEO prices used by the cost estimate. Nothing
 * else in the codebase may hard-code a price; the estimate reads these.
 *
 * Source (retrieved 2026-11-10, public pages, no API call):
 * - SERP Google Organic, Standard queue, normal priority:
 *   https://dataforseo.com/pricing/serp/google-organic-serp-api
 *   "Per SERP 10 results" = $0.0006. Every additional 10 results cost the FULL
 *   base price ("+1 base price per each additional 10 results"); the depth is
 *   rounded up to the next ten
 *   (https://dataforseo.com/help-center/serp-api-pricing-depth-update-faq,
 *   "Updated 29.10.2026"). OpenSEO's 0.00045 USD per extra page is outdated.
 * - Search operators: "x5 base price per operator used"
 *   (https://docs.dataforseo.com/v3/serp/google/organic/task_post/: "charge per
 *   task will be multiplied by 5").
 * - Search volume (Google Ads, Standard), per task, regardless of keyword count:
 *   https://dataforseo.com/pricing/keywords-data/google-ads — $0.06 per task.
 * - The device adds no surcharge.
 *
 * Prices change. Update the values AND `SERP_COST_PRICES_AS_OF` together; the
 * date is shown to the user next to every estimate.
 */

/** USD per page of 10 organic results (Standard queue). */
export const SERP_PAGE_USD = 0.0006;

/** Results covered by one billed page. */
export const SERP_RESULTS_PER_PAGE = 10;

/** Task price factor when the keyword uses a search operator. */
export const SERP_OPERATOR_MULTIPLIER = 5;

/** USD per search-volume task (Google Ads, Standard queue). */
export const VOLUME_TASK_USD = 0.06;

/** Maximum keywords in one search-volume task. */
export const VOLUME_KEYWORDS_PER_TASK = 1000;

/** Date the prices above were last checked against the public price pages. */
export const SERP_COST_PRICES_AS_OF = "2026-11-10";
