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
 * - Poisoned-SERP check: one extra page per task, see SERP_POISON_CHECK_PAGES
 *   (DataForSEO pricing notice, 2026-12-07).
 * - Live mode (one request, answered at once), checked 2026-12-11 on the same
 *   pricing page: "Live mode ... Per SERP 10 results $0.002". Resolving poisoned
 *   results adds one base price (the page: "+1 base price, total = 2x base
 *   price"), expanding "people also ask" questions adds "+$0.00015 per click"
 *   (the live endpoint accepts a click depth of 1 to 4).
 * - The device adds no surcharge.
 *
 * Prices change. Update the values AND `SERP_COST_PRICES_AS_OF` together; the
 * date is shown to the user next to every estimate.
 */

/** USD per page of 10 organic results (Standard queue). */
export const SERP_PAGE_USD = 0.0006;

/** Results covered by one billed page. */
export const SERP_RESULTS_PER_PAGE = 10;

/**
 * Pages the poisoned-SERP check (`resolve_poisoned_results`) adds to every task,
 * clean or not: one extra SERP page. Pricing notice from DataForSEO, default on
 * from 2026-12-21: Standard normal $0.0006 → $0.0012, Standard high $0.0012 →
 * $0.0024, Live normal $0.002 → $0.004 (each for a 10-result task).
 */
export const SERP_POISON_CHECK_PAGES = 1;

/** USD per page of 10 organic results in Live mode (answered in the same request). */
export const SERP_LIVE_PAGE_USD = 0.002;

/** USD per expanded "people also ask" question on a live SERP request. */
export const PAA_CLICK_USD = 0.00015;

/** Task price factor when the keyword uses a search operator. */
export const SERP_OPERATOR_MULTIPLIER = 5;

/** USD per search-volume task (Google Ads, Standard queue). */
export const VOLUME_TASK_USD = 0.06;

/** Maximum keywords in one search-volume task. */
export const VOLUME_KEYWORDS_PER_TASK = 1000;

/** Date the prices above were last checked against the public price pages. */
export const SERP_COST_PRICES_AS_OF = "2026-12-07";
