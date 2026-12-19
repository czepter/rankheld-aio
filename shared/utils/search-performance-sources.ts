/**
 * The source of the Search Performance pages: Google, Bing or both. The value
 * lives in the URL (`?source=`) like the other filters.
 *
 * A project without a Bing site always reads as `google`, so its pages stay
 * what they were before Bing existed.
 */

import { normalizeProjectKeywordQuery } from "./keyword-query-normalize";

export const SEARCH_PERFORMANCE_SOURCES = ["all", "google", "bing"] as const;
export type SearchPerformanceSource =
  (typeof SEARCH_PERFORMANCE_SOURCES)[number];

export type SearchPerformanceSourceInput = {
  /** A Bing site is bound to the project. */
  connected: boolean;
  /** `ok`: the Bing access works; `reauth`: expired, stored data still served. */
  gate: "missing" | "reauth" | "ok";
};

export const isSearchPerformanceSource = (
  value: unknown,
): value is SearchPerformanceSource =>
  typeof value === "string" &&
  (SEARCH_PERFORMANCE_SOURCES as readonly string[]).includes(value);

/** `all` while Bing works, else `google`. */
export function defaultSearchPerformanceSource(
  input: SearchPerformanceSourceInput,
): SearchPerformanceSource {
  return input.connected && input.gate === "ok" ? "all" : "google";
}

/**
 * The source a page shows. Without a Bing site it is `google`, whatever the
 * URL says. With one, a valid URL value wins and anything else falls back to
 * the default.
 */
export function resolveSearchPerformanceSource(
  raw: unknown,
  input: SearchPerformanceSourceInput,
): SearchPerformanceSource {
  if (!input.connected) return "google";
  const value = Array.isArray(raw) ? raw[0] : raw;
  return isSearchPerformanceSource(value)
    ? value
    : defaultSearchPerformanceSource(input);
}

export const sourceIncludesGoogle = (source: SearchPerformanceSource) =>
  source !== "bing";

export const sourceIncludesBing = (source: SearchPerformanceSource) =>
  source !== "google";

/** Google and Bing rows of one query meet on this key. */
export const searchPerformanceQueryKey = (query: string) =>
  normalizeProjectKeywordQuery(query);

/**
 * Google and Bing rows of one page meet on this key: host and path without a
 * trailing slash. Kept in step with `pageIdentityKey` of the server; a URL
 * with a query string or a hash has no key and meets only itself.
 */
export function searchPerformancePageKey(url: string): string {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    if (pathname !== "/" && (parsed.search !== "" || parsed.hash !== "")) {
      return url;
    }
    return `${parsed.host.toLowerCase()}${pathname}`;
  } catch {
    return url;
  }
}
