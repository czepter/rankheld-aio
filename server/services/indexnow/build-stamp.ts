/**
 * Some sites stamp every URL of their sitemap with the time of the build. A
 * `lastmod` like that says nothing about a page, and taken at its word it
 * would announce the whole site after every deploy.
 */
export const BUILD_STAMP_SHARE = 0.9;
export const BUILD_STAMP_WINDOW_MS = 60 * 60 * 1000;
/** Smaller sitemaps cannot be told from a site that changed all at once. */
export const BUILD_STAMP_MIN_URLS = 10;

type Dated = { lastmod: Date | null };

/**
 * Whether at least 90 % of the URLs carry a `lastmod` within one hour of each
 * other.
 */
export function isBuildStamped(entries: Dated[]): boolean {
  if (entries.length < BUILD_STAMP_MIN_URLS) return false;
  const times = entries
    .flatMap((entry) => (entry.lastmod ? [entry.lastmod.getTime()] : []))
    .sort((a, b) => a - b);

  let best = 0;
  let from = 0;
  for (let to = 0; to < times.length; to++) {
    while (times[to]! - times[from]! > BUILD_STAMP_WINDOW_MS) from++;
    best = Math.max(best, to - from + 1);
  }
  return best >= entries.length * BUILD_STAMP_SHARE;
}

/**
 * Takes the `lastmod` away from every URL of a sitemap that looks build
 * stamped, so only new URLs of it count. Sitemaps are judged one by one.
 */
export function dropBuildStampedLastmods<
  T extends Dated & { sitemap?: string },
>(entries: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const key = entry.sitemap ?? "";
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const stamped = new Set(
    [...groups]
      .filter(([, group]) => isBuildStamped(group))
      .map(([key]) => key),
  );
  if (stamped.size === 0) return entries;
  return entries.map((entry) =>
    stamped.has(entry.sitemap ?? "") ? { ...entry, lastmod: null } : entry,
  );
}
