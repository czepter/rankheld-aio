/** Numbers the Bing client and sync depend on. One place, so tests and jobs agree. */

/** Requests per minute and connection, enforced through the Redis limiter. */
export const BING_RATE_PER_MINUTE = 60;
export const BING_RATE_WINDOW_SECONDS = 60;
/** The longest a request waits for its turn before it fails with RATE_LIMIT. */
export const BING_RATE_MAX_WAIT_SECONDS = 30;

export const BING_HTTP_TIMEOUT_MS = 30_000;
export const BING_HTTP_MAX_BYTES = 10 * 1024 * 1024;

/** `GetLinkCounts` is paged; the loop stops here whatever `TotalPages` says. */
export const BING_LINKCOUNT_MAX_PAGES = 50;
/** Crawl issues stored per day; the excess is counted as skipped. */
export const BING_CRAWL_ISSUES_MAX_PER_DAY = 5000;
/** `SubmitUrlBatch` takes at most this many URLs per call. */
export const BING_SUBMIT_MAX_URLS = 500;

/** The access token is refreshed when less than this is left. */
export const BING_TOKEN_REFRESH_MARGIN_SECONDS = 120;

export const BING_SYNC_RUN_RETENTION_DAYS = 90;
export const BING_SUBMISSION_LOG_RETENTION_DAYS = 365;
