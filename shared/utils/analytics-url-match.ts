/**
 * Matching a Google Analytics landing page to a page of the project.
 *
 * Deliberately strict (RANKH-65): a wrong match puts another page's results on
 * a page, an unmatched row is listed and can be fixed. The rules are:
 *
 * 1. `(not set)` and empty paths never match.
 * 2. The host is lower-cased and a leading `www.` is dropped on both sides;
 *    fragment and query string are dropped, the path is percent-decoded and
 *    lower-cased and a trailing slash counts as none.
 * 3. Host and path must be equal to those of `pages.url`. No prefix, pattern
 *    or fuzzy match, and the scheme is not part of the comparison.
 */

export type MatchablePage = { id: number; url: string };

const PLACEHOLDER = /^\(.*\)$/;

function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
}

/**
 * Google reports a path as it was requested (`/%C3%BCber-uns` or
 * `/über-uns`) and `pages.url` is percent-encoded by the URL parser, so both
 * sides are decoded before they are compared. An invalid sequence is kept as
 * it is.
 */
function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Path without query string and fragment, decoded, lower-case, no trailing slash. */
function normalizePath(path: string): string {
  const withoutQuery = path.split("#")[0]!.split("?")[0]!;
  const lower = decodePath(withoutQuery).toLowerCase();
  const trimmed = lower.replace(/\/+$/, "");
  return trimmed;
}

/** `(host, path)` key of a landing page, or null when it can never match. */
export function landingPageKey(host: string, path: string): string | null {
  const rawPath = path.trim();
  const rawHost = host.trim();
  if (!rawPath || !rawHost) return null;
  if (PLACEHOLDER.test(rawPath) || PLACEHOLDER.test(rawHost)) return null;
  if (!rawPath.startsWith("/")) return null;
  return `${normalizeHost(rawHost)}${normalizePath(rawPath)}`;
}

/** Key of a page URL in the same form, or null for an unparsable URL. */
export function pageUrlKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    return landingPageKey(parsed.hostname, parsed.pathname || "/");
  } catch {
    return null;
  }
}

/**
 * A matcher over a fixed list of pages, for callers that match many rows. When
 * two pages normalise to the same key (`/Blog` and `/blog`), the one with the
 * lowest id wins, so the result does not depend on the order of the list.
 */
export function createLandingPageMatcher(
  pages: readonly MatchablePage[],
): (host: string, path: string) => number | null {
  const index = new Map<string, number>();
  for (const page of pages) {
    const key = pageUrlKey(page.url);
    if (key === null) continue;
    const known = index.get(key);
    if (known === undefined || page.id < known) index.set(key, page.id);
  }

  return (host, path) => {
    const key = landingPageKey(host, path);
    return key === null ? null : (index.get(key) ?? null);
  };
}

/** The id of the page that `host` + `path` belong to, or null. */
export function matchLandingPage(
  host: string,
  path: string,
  pages: readonly MatchablePage[],
): number | null {
  return createLandingPageMatcher(pages)(host, path);
}
