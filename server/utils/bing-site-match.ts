/**
 * Picks the Bing site that fits a project's root URL. Bing sites are URLs
 * (`https://example.com/`, `http://www.example.com/blog/`), so the match is by
 * host with `www`, scheme and trailing slash ignored. It only ever suggests:
 * the user chooses the site.
 */

export type BingSiteCandidate = {
  siteUrl: string;
  verified: boolean;
};

export function bingHostOf(value: string): string {
  const trimmed = value.trim();
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    return new URL(withScheme).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return trimmed
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
      .replace(/^www\./, "")
      .replace(/[/?#].*$/, "")
      .toLowerCase();
  }
}

function isRootPath(siteUrl: string): boolean {
  try {
    const path = new URL(siteUrl).pathname;
    return path === "" || path === "/";
  } catch {
    return true;
  }
}

/**
 * Exact host first, then a verified parent host (`example.com` for
 * `shop.example.com`). Among equals, a site at the root path beats one at a
 * sub-path, and `https` beats `http`.
 */
export function matchBingSite<T extends BingSiteCandidate>(
  sites: readonly T[],
  rootUrl: string,
): T | null {
  const rootHost = bingHostOf(rootUrl);
  if (!rootHost) return null;
  const verified = sites.filter((site) => site.verified && site.siteUrl);

  const rank = (site: T) =>
    (isRootPath(site.siteUrl) ? 0 : 2) +
    (site.siteUrl.toLowerCase().startsWith("https://") ? 0 : 1);
  const best = (candidates: T[]) =>
    [...candidates].sort((a, b) => rank(a) - rank(b))[0] ?? null;

  const exact = verified.filter((site) => bingHostOf(site.siteUrl) === rootHost);
  if (exact.length > 0) return best(exact);

  const parents = verified.filter((site) => {
    const host = bingHostOf(site.siteUrl);
    return host !== "" && rootHost.endsWith(`.${host}`);
  });
  return best(parents);
}
