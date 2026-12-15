import type {
  PageComparisonSignals,
  TermCount,
} from "~~/shared/types/page-comparison";
import { matchWords } from "~~/shared/utils/target-match";

import { DE_STOP_WORDS } from "./stop-words-de";

export { DE_STOP_WORDS };

/** A shorter cut stored a count-2 term of a long page as absent. */
export const TERM_HARD_LIMIT = 2000;

const MIN_WORD_LENGTH = 3;

const keeps = (token: string) =>
  token.length >= MIN_WORD_LENGTH &&
  !DE_STOP_WORDS.has(token) &&
  !/\d/.test(token);

function ranked(counts: Map<string, number>): {
  terms: TermCount[];
  cutoff: number;
} {
  const all: TermCount[] = [...counts].filter(([, count]) => count >= 2);
  all.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (all.length <= TERM_HARD_LIMIT) return { terms: all, cutoff: 2 };
  const terms = all.slice(0, TERM_HARD_LIMIT);
  return { terms, cutoff: terms[terms.length - 1]![1] + 1 };
}

export function termFrequency(
  mainText: string,
  wordTotal: number,
): PageComparisonSignals["terms"] {
  const tokens = matchWords(mainText);
  const words = new Map<string, number>();
  const pairs = new Map<string, number>();
  let previous: string | null = null;
  for (const token of tokens) {
    if (!keeps(token)) {
      previous = null;
      continue;
    }
    words.set(token, (words.get(token) ?? 0) + 1);
    if (previous !== null) {
      const pair = `${previous} ${token}`;
      pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
    }
    previous = token;
  }
  const w = ranked(words);
  const p = ranked(pairs);
  return {
    wordTotal,
    words: w.terms,
    pairs: p.terms,
    wordsCutoff: w.cutoff,
    pairsCutoff: p.cutoff,
  };
}

export function per1000(count: number, wordTotal: number): number {
  return wordTotal === 0 ? 0 : Math.round((count / wordTotal) * 1000);
}
