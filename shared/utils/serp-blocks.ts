import type {
  SerpFeatureFlag,
  SerpFeatureItem,
} from "~~/shared/types/serp-rankings";
import { findOwnProfile } from "./own-profiles";

/**
 * Whether the project is inside the blocks of one measured SERP. One rule for
 * the overview, the keyword matrix and the keyword detail.
 */
export const SERP_BLOCKS = [
  "ai_overview",
  "local_pack",
  "images",
  "compare_sites",
  "video",
  "people_also_ask",
] as const satisfies readonly SerpFeatureFlag[];

export type SerpBlock = (typeof SERP_BLOCKS)[number];

/** `unknown`: the block is there, but whether we are in it was not recorded. */
export type SerpBlockState = "in" | "out" | "none" | "unknown";

export type SerpOwnIdentity = {
  domain: string;
  profileUrls: readonly string[];
  /** Name of the Google business profile; local pack entries carry nothing else. */
  businessName: string | null;
};

export type SerpBlockPresence = {
  state: SerpBlockState;
  /** Entries the block holds. */
  entries: number;
  /** Own spots inside the block, ascending. */
  places: number[];
  /** Everyone else in the block, each once: domain, or name in the local pack. */
  others: string[];
};

const bareDomain = (domain: string) =>
  domain.toLowerCase().replace(/^www\./, "");

const GOOGLE_DOMAIN_RE = /^google\.[a-z.]+$/;

const nameKey = (name: string) =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Older image rows stored the page only, so the domain comes from its URL. */
function itemDomain(item: SerpFeatureItem): string | null {
  let domain = item.domain;
  if (!domain && item.url) {
    try {
      domain = new URL(item.url).hostname;
    } catch {
      return null;
    }
  }
  if (!domain) return null;
  const bare = bareDomain(domain);
  return GOOGLE_DOMAIN_RE.test(bare) ? null : bare;
}

export function isOwnBlockItem(
  item: SerpFeatureItem,
  identity: SerpOwnIdentity,
): boolean {
  const domain = itemDomain(item);
  const own = bareDomain(identity.domain);
  if (domain && (domain === own || domain.endsWith(`.${own}`))) return true;
  if (item.url && findOwnProfile(item.url, identity.profileUrls) !== null) {
    return true;
  }
  if (item.type !== "local_pack" || !item.title || !identity.businessName) {
    return false;
  }
  const wanted = nameKey(identity.businessName);
  return wanted !== "" && nameKey(item.title).includes(wanted);
}

export function blockPresence(
  block: SerpBlock,
  row: {
    features: readonly string[];
    featureItems: readonly SerpFeatureItem[];
  },
  identity: SerpOwnIdentity,
): SerpBlockPresence {
  const items = row.featureItems.filter((item) => item.type === block);
  if (items.length === 0) {
    const state = row.features.includes(block) ? "unknown" : "none";
    return { state, entries: 0, places: [], others: [] };
  }

  const own = items.filter((item) => isOwnBlockItem(item, identity));
  const others = new Set<string>();
  for (const item of items) {
    if (own.includes(item)) continue;
    const label = block === "local_pack" ? item.title : itemDomain(item);
    if (label) others.add(label);
  }

  /* Not finding ourselves only means "out" if we could have been recognised:
     a local pack needs the business name, a question needs a source. */
  const recognisable =
    block === "local_pack"
      ? Boolean(identity.businessName)
      : block === "people_also_ask"
        ? items.some((item) => item.url)
        : true;

  return {
    state: own.length > 0 ? "in" : recognisable ? "out" : "unknown",
    entries: items.length,
    places: own
      .flatMap((item) => (item.rank === null ? [] : [item.rank]))
      .sort((a, b) => a - b),
    others: [...others],
  };
}
