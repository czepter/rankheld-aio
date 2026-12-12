/**
 * Everything that names an Umami endpoint, parameter or field.
 *
 * Confirmed against an own installation with an administrator's key: the
 * website list, statistics and entry pages, the `referrer` filter (it counts
 * the same visits as Umami's own organic search channel), and 401 for a bad
 * key. A visit that reaches the site from search only on a later page is in
 * the statistics and not in the entry pages, so their sum can be lower.
 *
 * UNVERIFIED, from the public documentation and source code (3.5):
 * - an installation older than 3.4.0 is recognised by the key settings route
 *   not existing (404) there;
 * - a key without administrator rights gets 401 for a website it may not read;
 * - the hosted service takes the same key header and routes under `/v1`, with
 *   50 calls in 15 seconds.
 */

export const UMAMI_WEBSITES_PATH = "/websites";
/** Exists from 3.4.0 on; asked without a key. */
export const UMAMI_VERSION_PROBE_PATH = "/me/api-keys";

export const UMAMI_PAGE_SIZE = 500;
/** Entry pages of one day are read up to this many pages. */
export const UMAMI_MAX_PAGES = 40;
export const UMAMI_SITES_PAGE_SIZE = 100;

/**
 * The search engines Umami itself counts as search. There is no channel filter,
 * so organic search is "referrer is one of these": a paid click whose medium
 * is not marked in the address is counted as well.
 */
export const UMAMI_SEARCH_DOMAINS = [
  "baidu.com",
  "bing.com",
  "duckduckgo.com",
  "ecosia.org",
  "google.",
  "msn.com",
  "search.brave.com",
  "yandex.",
] as const;

/**
 * A name ending in a dot stands for every country domain of it: `google.de`,
 * `google.co.uk`. Written without commas, which would split the filter value.
 */
const COUNTRY_DOMAIN = "([a-z][a-z][a-z]?|com?\\.[a-z][a-z])";

const anchored = (domain: string) =>
  `(^|\\.)${domain.replaceAll(".", "\\.")}${domain.endsWith(".") ? COUNTRY_DOMAIN : ""}$`;

/** The value of the `referrer` filter: `re.` marks a regular expression. */
export const UMAMI_ORGANIC_REFERRER = `re.${UMAMI_SEARCH_DOMAINS.map(anchored).join("|")}`;
