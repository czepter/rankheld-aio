import type {
  OwnProfileStat,
  OwnProfileSuggestion,
} from "../types/own-profiles";
import {
  findOwnProfile,
  ownProfileLabel,
  splitUrl,
  urlMatchesOwnProfile,
} from "./own-profiles";

/**
 * Pure derivation behind the own-profile stats and suggestions: the profile
 * address of a platform URL, the project's brand keys and the matching.
 */

export type SerpEntry = {
  /** One entry per tracked keyword: its latest organic results. */
  cuid: string;
  items: ReadonlyArray<{ rank: number; url: string; title: string }>;
};

type Platform =
  | "instagram"
  | "facebook"
  | "pinterest"
  | "tiktok"
  | "x"
  | "youtube"
  | "linkedin"
  | "xing";

/** First path segments that are pages of the platform, not profiles. One place. */
export const RESERVED_SEGMENTS: Record<Platform, ReadonlySet<string>> = {
  instagram: new Set([
    "p",
    "reel",
    "reels",
    "explore",
    "stories",
    "tv",
    "accounts",
    "direct",
    "about",
    "legal",
    "developer",
    "directory",
    "web",
    "tags",
    "locations",
    "share",
  ]),
  facebook: new Set([
    "groups",
    "events",
    "watch",
    "marketplace",
    "pages",
    "people",
    "photo",
    "photos",
    "photo.php",
    "permalink.php",
    "story.php",
    "sharer",
    "sharer.php",
    "share",
    "login",
    "login.php",
    "help",
    "policies",
    "privacy",
    "reel",
    "reels",
    "public",
    "hashtag",
    "gaming",
    "profile.php",
    "dialog",
    "plugins",
    "business",
    "ads",
    "video",
    "videos",
    "notes",
    "stories",
    "l.php",
  ]),
  pinterest: new Set([
    "pin",
    "search",
    "ideas",
    "topics",
    "today",
    "explore",
    "news_hub",
    "business",
    "categories",
    "login",
    "videos",
    "shop",
    "settings",
    "_",
  ]),
  x: new Set([
    "search",
    "hashtag",
    "i",
    "intent",
    "home",
    "explore",
    "share",
    "login",
    "settings",
    "messages",
    "notifications",
    "compose",
    "tos",
    "privacy",
    "about",
  ]),
  tiktok: new Set(),
  youtube: new Set(),
  linkedin: new Set(),
  xing: new Set(),
};

function platformOf(host: string): Platform | null {
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (on("instagram.com")) return "instagram";
  if (on("facebook.com")) return "facebook";
  if (/(?:^|\.)pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host)) {
    return "pinterest";
  }
  if (on("tiktok.com")) return "tiktok";
  if (on("x.com") || on("twitter.com")) return "x";
  if (on("youtube.com")) return "youtube";
  if (on("linkedin.com")) return "linkedin";
  if (on("xing.com")) return "xing";
  return null;
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export type ProfileAddress = {
  /** Normalised profile address, e.g. `pinterest.de/50mmfreunde`. */
  url: string;
  /** The account name without `@`, e.g. `50mmfreunde`. */
  handle: string;
};

/**
 * The profile address a platform URL belongs to, or null when the host is no
 * known platform or the path is not a profile (a pin, a post, a search).
 */
export function profileFromUrl(input: string): ProfileAddress | null {
  const parts = splitUrl(input);
  if (!parts) return null;
  const platform = platformOf(parts.host);
  if (!platform) return null;
  const segments = parts.path.split("/").filter(Boolean);
  const first = segments[0];
  const second = segments[1];
  if (!first) return null;
  const at = (path: string, handle: string): ProfileAddress | null =>
    handle ? { url: `${parts.host}/${path}`, handle } : null;

  switch (platform) {
    case "instagram":
    case "facebook":
    case "pinterest":
    case "x": {
      if (RESERVED_SEGMENTS[platform].has(first.toLowerCase())) return null;
      if (first.startsWith("@")) return null;
      return at(first, decode(first));
    }
    case "tiktok":
      return first.startsWith("@") ? at(first, decode(first).slice(1)) : null;
    case "youtube": {
      if (first.startsWith("@")) return at(first, decode(first).slice(1));
      if (["c", "channel", "user"].includes(first) && second) {
        return at(`${first}/${second}`, decode(second));
      }
      return null;
    }
    case "linkedin":
      return ["company", "in"].includes(first) && second
        ? at(`${first}/${second}`, decode(second))
        : null;
    case "xing":
      return ["pages", "profile"].includes(first) && second
        ? at(`${first}/${second}`, decode(second))
        : null;
  }
}

/** Lowercase, letters and digits only: "50mm freunde" and "@50mm-freunde" agree. */
export function brandForm(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

const MIN_KEY_LENGTH = 4;
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov"]);

/** The registrable label of a host: `www.50mm-freunde.de` -> `50mm-freunde`. */
export function registrableLabel(rootUrl: string): string {
  const parts = splitUrl(rootUrl);
  if (!parts) return "";
  const labels = parts.host.split(".");
  if (labels.length < 2) return "";
  const tld = labels[labels.length - 1]!;
  const prev = labels[labels.length - 2]!;
  if (labels.length >= 3 && tld.length === 2 && SECOND_LEVEL.has(prev)) {
    return labels[labels.length - 3]!;
  }
  return prev;
}

/** Brand keys from the project name and the root domain; short ones dropped. */
export function brandKeys(name: string, rootUrl: string): string[] {
  const keys = [brandForm(name), brandForm(registrableLabel(rootUrl))].filter(
    (key) => key.length >= MIN_KEY_LENGTH,
  );
  return [...new Set(keys)];
}

/** The piece of `text` that reads as `key`, with its original spelling. */
function originalSpelling(text: string, key: string): string | null {
  let form = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of text) {
    const normalized = brandForm(char);
    for (let i = 0; i < normalized.length; i += 1) {
      starts.push(index);
      ends.push(index + char.length);
    }
    form += normalized;
    index += char.length;
  }
  const at = form.indexOf(key);
  if (at === -1) return null;
  return text.slice(starts[at]!, ends[at + key.length - 1]!);
}

export type BrandMatch = {
  matchedIn: "title" | "address";
  matchedText: string;
};

/** Address wins over title: a handle with the brand in it is the stronger sign. */
export function matchBrand(
  keys: readonly string[],
  title: string,
  handle: string,
): BrandMatch | null {
  const handleForm = brandForm(handle);
  if (keys.some((key) => handleForm.includes(key))) {
    return { matchedIn: "address", matchedText: handle };
  }
  for (const key of keys) {
    const text = originalSpelling(title, key);
    if (text) return { matchedIn: "title", matchedText: text };
  }
  return null;
}

/** Per saved profile: in how many SERPs it ranks organically and best rank. */
export function profileStats(
  profiles: readonly string[],
  entries: readonly SerpEntry[],
): OwnProfileStat[] {
  return profiles.map((url) => {
    let serpCount = 0;
    let bestRank: number | null = null;
    for (const entry of entries) {
      const ranks = entry.items
        .filter((item) => urlMatchesOwnProfile(item.url, url))
        .map((item) => item.rank);
      if (ranks.length === 0) continue;
      serpCount += 1;
      const best = Math.min(...ranks);
      bestRank = bestRank === null ? best : Math.min(bestRank, best);
    }
    return { url, serpCount, bestRank };
  });
}

export const MAX_SUGGESTIONS = 10;

export function profileSuggestions(
  entries: readonly SerpEntry[],
  options: {
    keys: readonly string[];
    saved: readonly string[];
    ownDomain: string;
  },
): OwnProfileSuggestion[] {
  if (options.keys.length === 0) return [];
  const own = options.ownDomain.replace(/^www\./, "").toLowerCase();
  const byUrl = new Map<
    string,
    {
      url: string;
      keywords: Set<string>;
      bestRank: number;
      match: BrandMatch;
    }
  >();

  for (const entry of entries) {
    for (const item of entry.items) {
      const profile = profileFromUrl(item.url);
      if (!profile) continue;
      const host = profile.url.split("/")[0]!;
      if (own && (host === own || host.endsWith(`.${own}`))) continue;
      if (findOwnProfile(profile.url, options.saved)) continue;
      const match = matchBrand(options.keys, item.title ?? "", profile.handle);
      if (!match) continue;

      const key = profile.url.toLowerCase();
      const found = byUrl.get(key);
      if (!found) {
        byUrl.set(key, {
          url: profile.url,
          keywords: new Set([entry.cuid]),
          bestRank: item.rank,
          match,
        });
        continue;
      }
      found.keywords.add(entry.cuid);
      found.bestRank = Math.min(found.bestRank, item.rank);
      if (match.matchedIn === "address") found.match = match;
    }
  }

  return [...byUrl.values()]
    .map((s): OwnProfileSuggestion => ({
      url: s.url,
      label: ownProfileLabel(s.url),
      serpCount: s.keywords.size,
      bestRank: s.bestRank,
      matchedIn: s.match.matchedIn,
      matchedText: s.match.matchedText,
    }))
    .sort((a, b) => b.serpCount - a.serpCount || a.bestRank - b.bestRank)
    .slice(0, MAX_SUGGESTIONS);
}
