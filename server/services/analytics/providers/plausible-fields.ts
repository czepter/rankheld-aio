/**
 * Everything that names a Plausible endpoint, metric, dimension or filter.
 *
 * UNVERIFIED: written from Plausible's public Stats API (v2) and Sites API
 * documentation, not confirmed against a live account or installation. Open in
 * particular:
 * - whether `time:day` can be grouped together with the entry page dimensions
 *   (if the API rejects it, one query per day is sent instead);
 * - whether a key made for the Stats API may read the Sites API, which the
 *   site list on the hosted service relies on;
 * - 402 and 403 are read as "the plan does not include API access";
 * - rows without a visit are left out of answers, not sent as zeros;
 * - the request limit of the hosted service (600 an hour per team).
 */

export const PLAUSIBLE_QUERY_PATH = "/api/v2/query";
export const PLAUSIBLE_SITES_PATH = "/api/v1/sites";

export const PLAUSIBLE_METRICS = ["visits", "visitors", "bounce_rate"] as const;

export const PLAUSIBLE_DIMENSIONS = {
  day: "time:day",
  entryHost: "visit:entry_page_hostname",
  entryPage: "visit:entry_page",
} as const;

export const PLAUSIBLE_ORGANIC_FILTER = [
  "is",
  "visit:channel",
  ["Organic Search"],
] as const;

export const PLAUSIBLE_PAGE_SIZE = 10_000;
/** One query is read up to this many pages. */
export const PLAUSIBLE_MAX_PAGES = 50;
export const PLAUSIBLE_SITES_PAGE_SIZE = 100;
