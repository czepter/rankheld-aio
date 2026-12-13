/**
 * Prices and limits of the domain research calls (RANKH-52).
 *
 * Checked 2026-12-11 on the provider's public pages, no API call:
 * - Price: https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api
 *   "DataForSEO Labs Google endpoints (with exceptions)
 *   /dataforseo_labs/google/<endpoint>/live", Live mode, "per task + per
 *   item", $0.012 + $0.00012. `domain_rank_overview`, `ranked_keywords` and
 *   `relevant_pages` are not among the page's exceptions, so one line covers
 *   all three. The clickstream flag (which this feature never sends) doubles it.
 * - Limits: the endpoint pages under
 *   https://docs.dataforseo.com/v3/dataforseo_labs/google/<endpoint>/live/.
 *   `limit` default 100, maximum 1000; `filters` up to 8 conditions;
 *   `order_by` up to 3 rules. The pages were read through a summary and not
 *   against a live answer: the limits are marked UNVERIFIED in the table below
 *   until a real call has confirmed them.
 *
 * Table of the story (RANKH-52, price check):
 *
 * | Endpoint              | Per request | Per row  | Rows (max) | Filters (max) | Checked    |
 * |-----------------------|-------------|----------|------------|---------------|------------|
 * | domain_rank_overview  | $0.012      | $0.00012 | 1000       | none          | 2026-12-11 |
 * | ranked_keywords       | $0.012      | $0.00012 | 1000       | 8 (UNVERIFIED)| 2026-12-11 |
 * | relevant_pages        | $0.012      | $0.00012 | 1000       | 8 (UNVERIFIED)| 2026-12-11 |
 *
 * Prices change. Update the values AND `asOf` together; the date is shown to
 * the user next to every estimate (`pricesAsOf`).
 */
export const DOMAIN_RESEARCH_PRICES = {
  /** USD per request (one task). */
  taskUsd: 0.012,
  /** USD per returned row. */
  rowUsd: 0.00012,
  /** UNVERIFIED: rows one request may return. */
  maxRowsPerRequest: 1000,
  /** UNVERIFIED: conditions in one `filters` array. */
  maxFilterConditions: 8,
  /** UNVERIFIED: rules in one `order_by` array. */
  maxSortRules: 3,
  /** UNVERIFIED: characters in one condition's value (a regular expression or a like pattern). */
  maxConditionValueLength: 1000,
  asOf: "2026-12-11",
} as const;

/** The verified-limit constant of the story (`LABS_MAX_FILTER_CONDITIONS`). */
export const LABS_MAX_FILTER_CONDITIONS =
  DOMAIN_RESEARCH_PRICES.maxFilterConditions;
