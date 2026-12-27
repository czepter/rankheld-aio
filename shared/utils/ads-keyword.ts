/**
 * What the Google Ads endpoints of the data provider accept as a keyword. The
 * server checks it before a call, the research table says it where a city
 * search has no local volume for a row.
 */

/** The provider refuses longer terms (Labs overview and Google Ads alike). */
export const MAX_KEYWORD_CHARS = 80;
export const MAX_KEYWORD_WORDS = 10;

/**
 * Characters Google Ads does not accept in a keyword. The provider's help
 * article lists "some" of them (`, ! @ % ^ ( ) = { } ; ~ \` < > ? \ | ―`) and
 * points to a regex over the rest of the Unicode ranges; this is what that
 * article states, not the whole regex, so a keyword can still be refused by the
 * provider: it then costs a failed batch. One refused keyword fails the whole
 * request ("a single wrong keyword can result in the collapse of the entire
 * batch"), which is why every keyword is checked before the call.
 *
 * - control characters (U+0000 to U+001F, U+007F to U+009F)
 * - the symbols listed above
 * - the fullwidth and specials blocks from U+FF5B on (the regex's last range)
 * - every 4-byte character (above U+FFFF: emoji, surrogate pairs), which makes
 *   the provider answer with an error for the whole array
 */
const ADS_FORBIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f,!@%^()={};~`<>?\\|―｛-￿]|[\ud800-\udfff]/u;

/** Whether a keyword is within the provider's length rules (80 characters, 10 words). */
export function keywordWithinLimits(keyword: string): boolean {
  return (
    keyword.length <= MAX_KEYWORD_CHARS &&
    keyword.split(" ").length <= MAX_KEYWORD_WORDS
  );
}

export type AdsKeywordProblem =
  { kind: "length" } | { kind: "character"; char: string };

/**
 * Why the Google Ads endpoints would not take this keyword, or null when they
 * would: within the limits, no forbidden character, and no code point above
 * U+FFFF (the `u` flag reads a surrogate pair as one character).
 */
export function adsKeywordProblem(keyword: string): AdsKeywordProblem | null {
  if (!keywordWithinLimits(keyword)) return { kind: "length" };
  for (const char of keyword) {
    if (ADS_FORBIDDEN.test(char) || (char.codePointAt(0) ?? 0) > 0xffff) {
      return { kind: "character", char };
    }
  }
  return null;
}

/** Whether the Google Ads endpoints would accept this keyword. */
export function adsAcceptsKeyword(keyword: string): boolean {
  return adsKeywordProblem(keyword) === null;
}
