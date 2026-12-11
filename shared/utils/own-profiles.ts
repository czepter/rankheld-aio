/**
 * A project's own third-party profiles (e.g. `instagram.com/50mmfreunde`).
 * An organic result on one of these addresses counts as the project's own in
 * every SERP. Matching happens at read time, so adding a profile applies to
 * the whole history.
 *
 * Normal form: lowercase host without `www.`/`m.`, path without query, hash
 * or trailing slash, no scheme, at least one path segment.
 */

/** Most profiles one project can save. */
export const MAX_OWN_PROFILES = 50;

const PLATFORM_LABELS: Record<string, string> = {
  "instagram.com": "Instagram",
  "facebook.com": "Facebook",
  "pinterest.com": "Pinterest",
  "youtube.com": "YouTube",
  "linkedin.com": "LinkedIn",
  "tiktok.com": "TikTok",
  "x.com": "X",
  "twitter.com": "X",
  "xing.com": "Xing",
};

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

function stripPrefixHost(host: string): string {
  return host.toLowerCase().replace(/^(?:www|m)\./, "");
}

function isOwnDomainHost(host: string, ownDomain: string): boolean {
  const own = stripPrefixHost(ownDomain);
  return own !== "" && (host === own || host.endsWith(`.${own}`));
}

export function splitUrl(input: string): { host: string; path: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = stripPrefixHost(url.hostname);
  if (!host || !host.includes(".")) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return { host, path };
}

/**
 * The normal form of one profile address, or null when the input is not a
 * usable profile: unparsable, a whole domain without a path, or the project's
 * own domain.
 */
export function normalizeOwnProfileUrl(
  input: string,
  ownDomain?: string | null,
): string | null {
  const parts = splitUrl(input);
  if (!parts) return null;
  if (parts.path === "" || parts.path === "/") return null;
  if (ownDomain && isOwnDomainHost(parts.host, ownDomain)) return null;
  return `${parts.host}${parts.path}`;
}

/** Normalises a list, dropping unusable entries and duplicates (order kept). */
export function normalizeOwnProfileUrls(
  inputs: readonly string[],
  ownDomain?: string | null,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const normalized = normalizeOwnProfileUrl(input, ownDomain);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

/**
 * Whether a result URL lies on a profile: same host, and the path equals the
 * profile path or continues below it. `/50mmfreunde/p/x` matches
 * `instagram.com/50mmfreunde`, `/50mmfreunde2` does not.
 */
export function urlMatchesOwnProfile(
  resultUrl: string,
  profile: string,
): boolean {
  const result = splitUrl(resultUrl);
  const wanted = splitUrl(profile);
  if (!result || !wanted || wanted.path === "") return false;
  if (result.host !== wanted.host) return false;
  const resultPath = result.path.toLowerCase();
  const wantedPath = wanted.path.toLowerCase();
  return resultPath === wantedPath || resultPath.startsWith(`${wantedPath}/`);
}

/** The first profile in `profiles` the URL lies on, or null. */
export function findOwnProfile(
  resultUrl: string,
  profiles: readonly string[],
): string | null {
  return profiles.find((p) => urlMatchesOwnProfile(resultUrl, p)) ?? null;
}

/**
 * Whether a SERP feature entry's source is the project: its own domain (or a
 * subdomain) or one of its own profiles.
 */
export function isOwnSerpSource(
  source: { domain: string | null; url: string | null },
  ownDomain: string,
  profiles: readonly string[],
): boolean {
  const host = source.domain ? stripPrefixHost(source.domain) : "";
  if (host && isOwnDomainHost(host, ownDomain)) return true;
  return source.url !== null && findOwnProfile(source.url, profiles) !== null;
}

/** Platform name for a profile (or any URL): Instagram, Facebook, …; the host otherwise. */
export function ownProfileLabel(profile: string): string {
  const parts = splitUrl(profile);
  if (!parts) return profile;
  for (const [domain, label] of Object.entries(PLATFORM_LABELS)) {
    if (parts.host === domain || parts.host.endsWith(`.${domain}`)) {
      return label;
    }
  }
  // Country domains such as pinterest.de / pinterest.co.uk.
  if (/^pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(parts.host)) {
    return "Pinterest";
  }
  return parts.host;
}
