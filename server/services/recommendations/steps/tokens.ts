/** Words that carry no meaning of their own in a search query (de, en). */
const STOP_WORDS = new Set([
  "der",
  "die",
  "das",
  "den",
  "dem",
  "des",
  "ein",
  "eine",
  "einen",
  "einem",
  "einer",
  "und",
  "oder",
  "für",
  "mit",
  "von",
  "vom",
  "zum",
  "zur",
  "auf",
  "bei",
  "ist",
  "sind",
  "wie",
  "was",
  "wer",
  "wo",
  "ich",
  "man",
  "nicht",
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "are",
  "was",
  "how",
  "what",
  "who",
  "where",
  "you",
  "your",
  "not",
]);

/**
 * Words of a query that a page title should contain: lowercased, split on
 * everything that is not a letter or digit, words under three characters and
 * stop words dropped, duplicates removed.
 */
export function queryTokens(query: string): string[] {
  const words = query
    .toLocaleLowerCase("und")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));

  return [...new Set(words)];
}
