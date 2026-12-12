import { normalizeSerpKeyword } from "./serp-keyword-normalize";
import {
  MAX_RESEARCH_SEEDS,
  MAX_RESEARCH_SEED_LENGTH,
  type KeywordResearchRow,
} from "../types/keyword-research";

/** A request error in transport-free form; the service turns it into a ServiceError. */
export type ResearchInputError = {
  status: number;
  code: string;
  message: string;
};

export const WILDCARD_NEEDS_WORD_MESSAGE =
  "A wildcard seed needs at least one fixed word";

/** `a*b` and `a  *  b` both mean the same pattern: stars are words of their own. */
export function normalizeSeed(seed: string): string {
  return normalizeSerpKeyword(seed.replaceAll("*", " * "));
}

export function isWildcardSeed(seed: string): boolean {
  return seed.includes("*");
}

/** The words of a wildcard seed that are not `*`, in order. */
export function wildcardLiteralWords(seed: string): string[] {
  return normalizeSeed(seed)
    .split(" ")
    .filter((word) => word !== "" && word !== "*");
}

/**
 * The provider seed of a seed: the seed itself, or for a wildcard the literal
 * words in order (the rows are cut against the pattern afterwards).
 */
export function providerSeed(seed: string): string {
  return isWildcardSeed(seed) ? wildcardLiteralWords(seed).join(" ") : seed;
}

/**
 * Matches a keyword against a wildcard seed. Each `*` stands for one or more
 * words; the pattern covers the whole keyword. Word by word with a table, so
 * the work is bounded by pattern words times keyword words (no backtracking).
 */
export function wildcardMatcher(seed: string): (keyword: string) => boolean {
  const pattern = normalizeSeed(seed)
    .split(" ")
    .filter((word) => word !== "");
  return (keyword) => {
    const words = normalizeSerpKeyword(keyword)
      .split(" ")
      .filter((word) => word !== "");
    // reach[j]: the pattern words so far can end exactly after keyword word j.
    let reach = new Array<boolean>(words.length + 1).fill(false);
    reach[0] = true;
    for (const part of pattern) {
      const next = new Array<boolean>(words.length + 1).fill(false);
      if (part === "*") {
        let open = false;
        for (let j = 1; j <= words.length; j += 1) {
          open = open || reach[j - 1]!;
          next[j] = open;
        }
      } else {
        for (let j = 1; j <= words.length; j += 1) {
          next[j] = reach[j - 1]! && words[j - 1] === part;
        }
      }
      reach = next;
    }
    return reach[words.length]!;
  };
}

export type ParsedSeeds =
  | { ok: true; seeds: string[] }
  | ({ ok: false } & ResearchInputError);

/**
 * 1 to 5 seeds from lines or commas (or an array): trimmed, normalised,
 * duplicates removed, each at most 200 characters. A sixth seed is refused,
 * never cut. A wildcard seed needs at least one literal word.
 */
export function parseSeeds(input: unknown): ParsedSeeds {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]/)
      : null;
  if (raw === null) {
    return { ok: false, status: 400, code: "invalid_seeds", message: "Seeds are required" };
  }
  const seen = new Set<string>();
  const seeds: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, status: 400, code: "invalid_seeds", message: "Seeds must be text" };
    }
    const trimmed = item.trim();
    if (trimmed === "") continue;
    if (trimmed.length > MAX_RESEARCH_SEED_LENGTH) {
      return {
        ok: false,
        status: 400,
        code: "seed_too_long",
        message: `A seed is at most ${MAX_RESEARCH_SEED_LENGTH} characters`,
      };
    }
    const seed = normalizeSeed(trimmed);
    // Whitespace controls were folded into spaces; what is left (NUL, escape,
    // ...) cannot be stored in a search's params and means nothing to the provider.
    if (/\p{Cc}/u.test(seed)) {
      return {
        ok: false,
        status: 400,
        code: "invalid_seeds",
        message: "Seeds cannot contain control characters",
      };
    }
    if (isWildcardSeed(seed) && wildcardLiteralWords(seed).length === 0) {
      return {
        ok: false,
        status: 400,
        code: "wildcard_needs_word",
        message: WILDCARD_NEEDS_WORD_MESSAGE,
      };
    }
    if (seen.has(seed)) continue;
    seen.add(seed);
    seeds.push(seed);
  }
  if (seeds.length === 0) {
    return { ok: false, status: 400, code: "invalid_seeds", message: "Seeds are required" };
  }
  if (seeds.length > MAX_RESEARCH_SEEDS) {
    return {
      ok: false,
      status: 400,
      code: "too_many_seeds",
      message: `At most ${MAX_RESEARCH_SEEDS} seeds per search`,
    };
  }
  return { ok: true, seeds };
}

/**
 * Merges the rows of several sources by normalised keyword; the first source
 * wins. The seed itself is left out (it has its own overview card).
 */
export function mergeResearchRows<
  Row extends { normalizedKeyword: string },
>(lists: readonly (readonly Row[])[], seed?: string): Row[] {
  const seen = new Set<string>(seed === undefined ? [] : [normalizeSerpKeyword(seed)]);
  const merged: Row[] = [];
  for (const list of lists) {
    for (const row of list) {
      if (seen.has(row.normalizedKeyword)) continue;
      seen.add(row.normalizedKeyword);
      merged.push(row);
    }
  }
  return merged;
}

/** Words in lower case, punctuation removed, sorted: "dog food best" = "best dog food". */
export function variantKey(keyword: string): string {
  return keyword
    .toLocaleLowerCase("und")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word !== "")
    .sort()
    .join(" ");
}

function byVolumeDesc(a: KeywordResearchRow, b: KeywordResearchRow): number {
  const av = a.volume ?? -1;
  const bv = b.volume ?? -1;
  if (av !== bv) return bv - av;
  return a.normalizedKeyword < b.normalizedKeyword ? -1 : 1;
}

/**
 * Rows whose words are the same form one group: the row with the highest
 * volume stays in the list and carries the others as `variants`. A pure
 * view over parsed rows, so switching it costs nothing.
 */
export function groupVariants(
  rows: readonly KeywordResearchRow[],
): KeywordResearchRow[] {
  const groups = new Map<string, KeywordResearchRow[]>();
  for (const row of rows) {
    const key = variantKey(row.keyword) || row.normalizedKeyword;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const grouped = new Set<KeywordResearchRow>();
  const result: KeywordResearchRow[] = [];
  for (const row of rows) {
    if (grouped.has(row)) continue;
    const group = groups.get(variantKey(row.keyword) || row.normalizedKeyword)!;
    group.forEach((member) => grouped.add(member));
    if (group.length === 1) {
      result.push(row);
      continue;
    }
    const [top, ...rest] = [...group].sort(byVolumeDesc);
    result.push({ ...top!, variants: rest });
  }
  return result;
}
