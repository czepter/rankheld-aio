import type { MatchLevel } from "../types/page-comparison";
import { countPhrase, matchWords, mentions, wordMatches } from "./target-match";

const RANK: Record<MatchLevel, number> = {
  none: 0,
  partial: 1,
  all_words: 2,
  exact: 3,
};

export function bestMatchLevel(
  levels: (MatchLevel | null)[],
): MatchLevel | null {
  let best: MatchLevel | null = null;
  for (const level of levels) {
    if (level !== null && (best === null || RANK[level] > RANK[best])) {
      best = level;
    }
  }
  return best;
}

export function matchLevel(
  text: string | null | undefined,
  keyword: string,
): MatchLevel | null {
  if (text === null || text === undefined) return null;
  const wanted = matchWords(keyword);
  if (wanted.length === 0) return "none";
  const words = matchWords(text);
  if (countPhrase(words, keyword) >= 1) return "exact";
  if (mentions(text, keyword)) return "all_words";
  if (wanted.some((part) => words.some((word) => wordMatches(word, part)))) {
    return "partial";
  }
  return "none";
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function urlMatchLevel(url: string, keyword: string): MatchLevel {
  let readable: string;
  try {
    const parsed = new URL(url);
    readable = `${parsed.hostname} ${decoded(parsed.pathname)}`;
  } catch {
    readable = decoded(url);
  }
  return matchLevel(readable.replace(/[-_/.+]/g, " "), keyword) ?? "none";
}
