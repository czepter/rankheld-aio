import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";

/**
 * How the own domain shows up on one measured SERP. A spot in the
 * similar-sites block (`compare_sites`) is not a ranking, so it is kept apart
 * from the organic rank instead of being folded into it.
 */
export type SerpPresence = "organic" | "block" | "both" | "none";

export function classifyPresence(
  organicRank: number | null,
  ownBlockPosition: number | null,
): SerpPresence {
  if (organicRank !== null) {
    return ownBlockPosition !== null ? "both" : "organic";
  }
  return ownBlockPosition !== null ? "block" : "none";
}

function normalizeDomain(domain: string): string {
  return domain.toLowerCase().replace(/^www\./, "");
}

/**
 * The own domain's entry with the smallest spot in the similar-sites block.
 * Domains match as in buildFeatureOwnership: case and a leading `www.` are
 * ignored, subdomains count. Entries without a domain or a spot never match.
 */
export function findOwnBlockEntry(
  featureItems: readonly SerpFeatureItem[],
  domain: string,
): (SerpFeatureItem & { rank: number }) | null {
  const needle = normalizeDomain(domain);
  let best: (SerpFeatureItem & { rank: number }) | null = null;
  for (const item of featureItems) {
    if (item.type !== "compare_sites" || !item.domain) continue;
    if (typeof item.rank !== "number") continue;
    const itemDomain = normalizeDomain(item.domain);
    if (itemDomain !== needle && !itemDomain.endsWith(`.${needle}`)) continue;
    if (!best || item.rank < best.rank) {
      best = { ...item, rank: item.rank };
    }
  }
  return best;
}

export function findOwnBlockPosition(
  featureItems: readonly SerpFeatureItem[],
  domain: string,
): number | null {
  return findOwnBlockEntry(featureItems, domain)?.rank ?? null;
}
