/**
 * Whether a text names a page's keyword or place (RANKH-85/86). Case,
 * punctuation and hyphens inside a word do not matter, and a word also counts
 * with an ending: "Hochzeitsfotografie" names "Hochzeitsfotograf".
 */

/** Shorter words must match exactly, or "in" would match "Innenstadt". */
const MIN_PREFIX_LENGTH = 4;

export function matchWords(text: string): string[] {
  return (
    text
      .normalize("NFKC")
      .toLocaleLowerCase("de")
      .replace(/(?<=\p{L})[-‐‑'’](?=\p{L})/gu, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

export const wordMatches = (word: string, wanted: string) =>
  word === wanted ||
  (wanted.length >= MIN_PREFIX_LENGTH && word.startsWith(wanted));

/** Every word of `phrase` stands somewhere in `text`, in any order. */
export function mentions(text: string, phrase: string): boolean {
  const words = matchWords(text);
  const wanted = matchWords(phrase);
  return (
    wanted.length > 0 &&
    wanted.every((part) => words.some((word) => wordMatches(word, part)))
  );
}

/** How often the phrase stands in the words, word after word. */
export function countPhrase(words: string[], phrase: string): number {
  const wanted = matchWords(phrase);
  if (wanted.length === 0) return 0;
  let count = 0;
  for (let at = 0; at + wanted.length <= words.length; at += 1) {
    if (wanted.every((part, i) => wordMatches(words[at + i]!, part))) {
      count += 1;
      at += wanted.length - 1;
    }
  }
  return count;
}

/** Words a title may carry beside the brand without saying what it offers. */
const TITLE_FILLER = new Set(
  "startseite start home willkommen welcome herzlich bei beim und and the der die das von by".split(
    " ",
  ),
);

/** The title names the brand (or a person listed as brand) and nothing else. */
export function isBrandOnlyTitle(
  title: string,
  brandTerms: readonly string[],
): boolean {
  let words = matchWords(title);
  let found = false;
  // Longest first, so that "Studio Müller" is not left over by "Müller".
  for (const term of [...brandTerms].sort((a, b) => b.length - a.length)) {
    const wanted = matchWords(term);
    if (wanted.length === 0) continue;
    for (let at = 0; at + wanted.length <= words.length; at += 1) {
      if (wanted.every((part, i) => words[at + i] === part)) {
        words = [...words.slice(0, at), ...words.slice(at + wanted.length)];
        found = true;
        at -= 1;
      }
    }
  }
  return found && words.every((word) => TITLE_FILLER.has(word));
}
