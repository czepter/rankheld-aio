/**
 * Free text that a database or a JSON column refuses (RANKH-52). A NUL byte
 * or a lone surrogate is accepted by JavaScript and a provider request, but
 * Postgres rejects the JSON it is stored in, after the money was spent. Such
 * text is turned away before any call.
 */

// Control characters are the point of this check.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const LONE_HIGH = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;
const LONE_LOW = /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Whether the text has a control character (tab and line break included) or a lone surrogate. */
export function hasUnsafeText(text: string): boolean {
  return CONTROL.test(text) || LONE_HIGH.test(text) || LONE_LOW.test(text);
}

/**
 * The text with its percent escapes resolved, as the address search sends it:
 * `%00` is six harmless characters until it is decoded. A lone `%` or a broken
 * escape leaves the text as it is.
 */
export function decodedText(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
