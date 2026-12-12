/**
 * Prices and limits of the backlink calls (RANKH-54, RANKH-55).
 *
 * Checked 2026-12-12 on the provider's public pages, no API call:
 * - Price: https://dataforseo.com/pricing/backlinks/backlinks, "All Backlinks
 *   endpoints /backlinks/*", Live mode, "Per task + per row": $0.024 + $0.000036.
 *   One row is one link, domain, page or (for summary) one target. Summary always
 *   returns one row, so it costs $0.024036. Filters and sorting cost nothing extra.
 *   Up to 1,000 rows per request.
 * - Account: pay as you go, no subscription, with a 50 USD minimum top-up. The
 *   error list still has 40204 "Access denied. Visit Plans and Subscriptions to
 *   activate your subscription and get access to this API"; the services treat
 *   it as the state "not activated" and expect no charge (the ledger records
 *   whatever the answer reports). No text may promise that it is free.
 * - Limits: https://docs.dataforseo.com/v3/backlinks/filters/ says up to 8
 *   filters per request; https://docs.dataforseo.com/v3/backlinks/overview/ says
 *   10,000 calls per minute and 30 simultaneous.
 *
 * Table of step 0 (RANKH-54):
 *
 * | Question                          | Answer                                            |
 * |-----------------------------------|---------------------------------------------------|
 * | Part of the existing account?     | Pay as you go, no subscription (see above)        |
 * | Minimum                           | 50 USD top-up, no monthly commitment              |
 * | Price per request / per row       | $0.024 / $0.000036 (all /backlinks/* endpoints)   |
 * | Scopes of `summary`               | domain, subdomain, page URL; no folder            |
 * | Spam filter on `summary`          | `backlinks_filters`, field `backlink_spam_score`  |
 * | History reaches back / granularity| from 2019-01-01, monthly; new and lost are 0 before May 2021 |
 *
 * Prices change. Update the values AND `asOf` together; the date is shown to
 * the user next to every estimate (`pricesAsOf`).
 */
export const BACKLINK_PRICES = {
  /** USD per request (one task). */
  taskUsd: 0.024,
  /** USD per returned row. */
  rowUsd: 0.000036,
  /** Rows one request may return. */
  maxRowsPerRequest: 1000,
  /** Conditions in one `backlinks_filters` array. */
  maxFilterConditions: 8,
  asOf: "2026-12-12",
} as const;

/** Months the overview chart and the archive seed show and store (about a year). */
export const BACKLINK_HISTORY_MONTHS = 12;

/**
 * First day a history request asks for. A fixed day, not "twelve months ago":
 * the request is part of the cache key, so a moving start would let a paid
 * history expire at every month change. The few extra rows cost
 * $0.000036 each; the answer is cut to `BACKLINK_HISTORY_MONTHS` when it is shown.
 */
export const BACKLINK_HISTORY_FROM = "2019-01-01";

/**
 * The provider's rank scale (documented: `one_hundred` or `one_thousand`, the
 * default is `one_thousand`). `one_hundred` is asked for so a rank reads 0 to
 * 100. Tables of RANKH-55 must use the same constant.
 */
export const BACKLINK_RANK_SCALE = "one_hundred";

/** The month the provider's `new_*` and `lost_*` history figures exist from; before it they are reported as 0. */
export const BACKLINK_NEW_LOST_FROM = "2021-05";
