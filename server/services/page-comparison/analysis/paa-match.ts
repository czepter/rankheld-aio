import type { PageComparisonSignals } from "~~/shared/types/page-comparison";
import { matchWords } from "~~/shared/utils/target-match";

import { DE_STOP_WORDS } from "./stop-words-de";

const JACCARD_MIN = 0.6;
/** Two longer words are the same when they share this many letters... */
const SAME_WORD_PREFIX = 5;
/** ...and differ only by an ending of at most this many letters. */
const SAME_WORD_ENDING = 2;

/** Lowercased words of a heading without stop words and numbers. Words are kept whole: compounds such as Hochzeitsfotograf and Hochzeitsreportage stay apart. */
export function reduceForMatch(text: string): string[] {
  return [
    ...new Set(
      matchWords(text).filter(
        (word) => !DE_STOP_WORDS.has(word) && !/^\d+$/.test(word),
      ),
    ),
  ];
}

/** Equal, or the same word with another ending ("kosten"/"kostet", "Preis"/"Preise"). */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < SAME_WORD_PREFIX || b.length < SAME_WORD_PREFIX) return false;
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) {
    common += 1;
  }
  return (
    common >= SAME_WORD_PREFIX &&
    a.length - common <= SAME_WORD_ENDING &&
    b.length - common <= SAME_WORD_ENDING
  );
}

const hasWord = (words: string[], word: string) =>
  words.some((other) => sameWord(word, other));

/** Words of a heading that are not the keyword's own. */
export function wordsBesidesKeyword(text: string, keyword = ""): string[] {
  const own = keyword ? reduceForMatch(keyword) : [];
  return reduceForMatch(text).filter((word) => !hasWord(own, word));
}

/**
 * Do two headings say the same? The keyword's own words are left out on both
 * sides: a heading made of the keyword matches every question that contains it.
 */
export function headingsMatch(a: string, b: string, keyword = ""): boolean {
  const left = wordsBesidesKeyword(a, keyword);
  const right = wordsBesidesKeyword(b, keyword);
  if (left.length === 0 || right.length === 0) return false;
  const shared = left.filter((word) => hasWord(right, word)).length;
  if (shared === 0) return false;
  const union = left.length + right.length - shared;
  if (shared / union >= JACCARD_MIN) return true;
  const [small, large] =
    left.length <= right.length ? [left, right] : [right, left];
  if (small.length >= 2) return small.every((word) => hasWord(large, word));
  // "Preise" and "Preise und Pakete": one word, one extra word.
  return small.length === 1 && large.length <= 2 && hasWord(large, small[0]!);
}

export function matchPaaQuestions(
  questions: string[],
  headings: { level: number; text: string }[],
  keyword = "",
): PageComparisonSignals["content"]["paa"] {
  const seen = new Set<string>();
  const distinct = questions
    .map((question) => question.trim())
    .filter((question) => {
      const key = question.toLocaleLowerCase("de");
      if (!question || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  // The H1 names the page; it is not an answer to a question.
  const candidates = headings.filter(
    (heading) => heading.level >= 2 && heading.level <= 4,
  );
  const used = new Set<number>();
  const matched = distinct.map((question) => {
    const at = candidates.findIndex(
      (heading, index) =>
        !used.has(index) && headingsMatch(question, heading.text, keyword),
    );
    if (at === -1) return { question, heading: null };
    used.add(at);
    return { question, heading: candidates[at]!.text };
  });
  return {
    total: distinct.length,
    matched: matched.filter((entry) => entry.heading !== null).length,
    questions: matched,
  };
}
