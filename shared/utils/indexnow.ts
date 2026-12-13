/**
 * IndexNow: the one place that knows the protocol's numbers.
 *
 * Checked against the public protocol description (indexnow.org/documentation,
 * 2026-12-11): JSON body `{ host, key, keyLocation, urlList }`, at most 10,000
 * URLs per request, key of 8 to 128 characters, key file `<key>.txt` holding the
 * key, status 200/202 accepted, 400 invalid format, 403 key not valid, 422 URLs
 * do not belong to the host, 429 too many requests.
 *
 * The protocol description names no engine addresses; both addresses below are
 * listed in the indexnow.org FAQ. Change them here and nowhere else.
 */

/** The shared endpoint: one POST reaches every participating engine. */
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** One participating engine's own endpoint, tried once when the shared one fails. */
export const INDEXNOW_FALLBACK_ENDPOINT = "https://www.bing.com/indexnow";

export const INDEXNOW_MAX_URLS_PER_REQUEST = 10_000;
export const INDEXNOW_REQUEST_TIMEOUT_MS = 10_000;
/** Longest URL accepted; anything longer is skipped as `invalid_url`. */
export const INDEXNOW_MAX_URL_LENGTH = 2048;

/** A host that was verified is checked again before a submission after this. */
export const INDEXNOW_RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;
/** Submission rows are kept this long. */
export const INDEXNOW_LOG_RETENTION_DAYS = 365;
/** Skipped URLs stored per submission row. */
export const INDEXNOW_MAX_STORED_SKIPPED = 200;
/**
 * A sitemap URL counts as pending only while a crawl in this window still
 * listed it, so a page that left the sitemap is not announced.
 */
export const INDEXNOW_SITEMAP_FRESH_DAYS = 3;

export const INDEXNOW_AUTO_DAILY_CAP_DEFAULT = 500;
export const INDEXNOW_AUTO_DAILY_CAP_MIN = 1;
export const INDEXNOW_AUTO_DAILY_CAP_MAX = 10_000;

export const INDEXNOW_SOURCES = [
  "selection",
  "pasted",
  "sitemap",
  "auto",
  "mcp",
] as const;
export type IndexNowSource = (typeof INDEXNOW_SOURCES)[number];

/** What a browser caller may name; `auto` and `mcp` are set by the server. */
export const INDEXNOW_CLIENT_SOURCES = [
  "selection",
  "pasted",
  "sitemap",
] as const;

/** `skipped`: nothing was sent, `error` says why (a log row with no URLs). */
export type IndexNowResult = "accepted" | "rejected" | "failed" | "skipped";

export type IndexNowSkipReason =
  "foreign_host" | "host_not_verified" | "invalid_url";

export type IndexNowSkippedUrl = {
  url: string;
  reason: IndexNowSkipReason;
};

/** Reasons a submission row's `error` can carry. */
export type IndexNowErrorCode =
  | "bad_request"
  | "key_invalid"
  | "url_host_mismatch"
  | "too_many_requests"
  | "rejected"
  | "unexpected_redirect"
  | "server_error"
  | "network_error"
  | "timeout"
  | "no_verified_host";

export type IndexNowHostState = {
  host: string;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
};

const KEY_PATTERN = /^[a-f0-9]{32}$/;

export function isIndexNowKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

export function indexNowKeyFileName(key: string): string {
  return `${key}.txt`;
}

/** Where the key file has to be served, on a host's https origin. */
export function indexNowKeyLocation(host: string, key: string): string {
  return `https://${host}/${indexNowKeyFileName(key)}`;
}

/** Lower-case host name of a root URL, or null when it is not one. */
export function hostOfRootUrl(rootUrl: string): string | null {
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(rootUrl)
    ? rootUrl
    : `https://${rootUrl}`;
  try {
    const host = new URL(candidate).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/** The bare and the `www` host of a project, bare first. */
export function indexNowHostsOf(rootUrl: string): string[] {
  const host = hostOfRootUrl(rootUrl);
  if (!host) return [];
  const bare = host.replace(/^www\./, "");
  return [bare, `www.${bare}`];
}

export type NormalizedIndexNowUrl =
  { ok: true; url: string; host: string } | { ok: false };

/**
 * One URL as it is sent: http(s) only, no credentials, no port, no fragment.
 * The host is what decides which request it belongs to.
 */
export function normalizeIndexNowUrl(raw: string): NormalizedIndexNowUrl {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > INDEXNOW_MAX_URL_LENGTH) {
    return { ok: false };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false };
  }
  if (parsed.username || parsed.password) return { ok: false };
  parsed.hash = "";
  return {
    ok: true,
    url: parsed.href,
    // `host` keeps a non-default port, which makes the URL foreign.
    host: parsed.host.toLowerCase(),
  };
}

/** The error code for a 4xx answer. */
export function indexNowErrorForStatus(status: number): IndexNowErrorCode {
  if (status === 400) return "bad_request";
  if (status === 403) return "key_invalid";
  if (status === 422) return "url_host_mismatch";
  if (status === 429) return "too_many_requests";
  if (status >= 500) return "server_error";
  if (status >= 300 && status < 400) return "unexpected_redirect";
  return "rejected";
}

/** Parses a sitemap `<lastmod>`; null when absent or not a date. */
export function parseSitemapLastmod(
  value: string | null | undefined,
): Date | null {
  const text = value?.trim();
  if (!text) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}
