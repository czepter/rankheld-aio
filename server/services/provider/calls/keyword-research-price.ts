import {
  ADS_LIVE_TASK_USD,
  ADS_VOLUME_KEYWORDS_PER_CALL,
  LABS_CLICKSTREAM_FACTOR,
  LABS_ROW_USD,
  LABS_TASK_USD,
} from "~~/shared/utils/serp-cost-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";

/**
 * Prices and limits of the keyword research calls, apart from the gateway so
 * they can be used (and tested) without a database.
 */

/** The provider refuses longer terms (Labs overview and Google Ads alike). */
const MAX_KEYWORD_CHARS = 80;
const MAX_KEYWORD_WORDS = 10;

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
  /[\u0000-\u001f\u007f-\u009f,!@%^()={};~`<>?\\|\u2015\uff5b-\uffff]|[\ud800-\udfff]/u;

/** Whether a keyword is within the provider's length rules (80 characters, 10 words). */
export function keywordWithinLimits(keyword: string): boolean {
  return (
    keyword.length <= MAX_KEYWORD_CHARS &&
    keyword.split(" ").length <= MAX_KEYWORD_WORDS
  );
}

/**
 * Labs price: one task plus every returned row, doubled with clickstream. The
 * rows are asked for, not known, so the expected price is the full limit and
 * the worst case is the same: a Labs call is not retried after a billed answer.
 */
export function labsPriceUsd(rows: number, clickstream: boolean): number {
  return roundUsd(
    (LABS_TASK_USD + LABS_ROW_USD * rows) *
      (clickstream ? LABS_CLICKSTREAM_FACTOR : 1),
  );
}

/** USD for the Google Ads search volume calls of `keywordCount` keywords. */
export function adsVolumePriceUsd(keywordCount: number): number {
  return roundUsd(
    Math.ceil(keywordCount / ADS_VOLUME_KEYWORDS_PER_CALL) * ADS_LIVE_TASK_USD,
  );
}

/**
 * Whether the Google Ads endpoints would take this keyword: within the limits,
 * no forbidden character, and no code point above U+FFFF (a lone or paired
 * surrogate; the `u` flag reads a pair as one character, so both are tested).
 */
export function adsAcceptsKeyword(keyword: string): boolean {
  if (!keywordWithinLimits(keyword)) return false;
  if (ADS_FORBIDDEN.test(keyword)) return false;
  for (const char of keyword) {
    if ((char.codePointAt(0) ?? 0) > 0xffff) return false;
  }
  return true;
}
