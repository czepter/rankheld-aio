import type { MatchLevel } from "~~/shared/types/page-comparison";
import {
  bestMatchLevel,
  matchLevel,
  urlMatchLevel,
} from "~~/shared/utils/page-comparison-match";
import { countPhrase, matchWords } from "~~/shared/utils/target-match";

export { bestMatchLevel, matchLevel, urlMatchLevel };

export function keywordHits(mainText: string, keyword: string): number {
  return countPhrase(matchWords(mainText), keyword);
}

export function keywordDensity(
  hits: number,
  keyword: string,
  mainWordCount: number,
): number {
  const words = matchWords(keyword).length;
  if (words === 0 || mainWordCount <= 0) return 0;
  return (
    Math.round(Math.min(1, (hits * words) / mainWordCount) * 10_000) / 10_000
  );
}

export function keywordInFirstWords(
  mainText: string,
  keyword: string,
  words = 100,
): boolean {
  const first = mainText.split(/\s+/).filter(Boolean).slice(0, words).join(" ");
  const level = matchLevel(first, keyword);
  return level === "exact" || level === "all_words";
}

export function keywordInHeading(
  headings: { level: number; text: string }[],
  keyword: string,
): MatchLevel | null {
  const h1s = headings.filter((heading) => heading.level === 1);
  if (h1s.length === 0) return null;
  return bestMatchLevel(
    h1s.map((heading) => matchLevel(heading.text, keyword)),
  );
}
