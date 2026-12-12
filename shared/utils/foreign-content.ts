/**
 * Foreign content is data (RANKH-55). Every source address, page title and
 * anchor of a backlink table comes from a page Rankheld does not control. The
 * server cleans it once when it reads the provider's answer; the UI uses the
 * same helpers for the display cut and for the one question that decides
 * whether an address may become a link.
 *
 * Pure, so it runs in the browser and on the server and is tested without
 * either.
 */

/** Characters of a title or an anchor the UI shows before it cuts the text. The export keeps the whole text. */
export const FOREIGN_TEXT_DISPLAY_LIMIT = 200;

/** `rel` of every link to an address Rankheld lists but does not control. */
export const EXTERNAL_LINK_REL = "noopener noreferrer nofollow";

/**
 * Line breaks and tabs inside a title or an anchor read as one space. Built
 * from strings: the line separators U+2028 and U+2029 must stay escaped.
 */
const WHITESPACE_CONTROL = new RegExp(
  "[\\t\\n\\v\\f\\r\\u0085\\u2028\\u2029]",
  "g",
);

/**
 * Everything else that is not text: C0 and C1 controls, and the marks that
 * reorder what is shown (left-to-right, right-to-left, the embeddings,
 * overrides and isolates, and the Arabic letter mark).
 */
const NOT_TEXT = new RegExp(
  // eslint-disable-next-line no-control-regex -- the control characters are what this removes
  "[\\u0000-\\u0008\\u000e-\\u001f\\u007f-\\u0084\\u0086-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]",
  "g",
);

const LONE_HIGH = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g;
const LONE_LOW = /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Text of a foreign page as data: line breaks and tabs become a space, other
 * control characters and direction overrides are removed, a lone surrogate
 * becomes U+FFFD (a database refuses it), and the edges are trimmed. Markup is
 * left as it is: it is shown literally, never rendered. Idempotent.
 */
export function cleanForeignText(value: string): string {
  return value
    .replace(LONE_HIGH, "�")
    .replace(LONE_LOW, "�")
    .replace(WHITESPACE_CONTROL, " ")
    .replace(NOT_TEXT, "")
    .trim();
}

/** `cleanForeignText` for a value that may be missing; empty text is missing too. */
export function cleanOptionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = cleanForeignText(value);
  return cleaned === "" ? null : cleaned;
}

/**
 * The text cut for display: at most `limit` characters (never inside a
 * surrogate pair), then an ellipsis. `truncated` tells the UI to offer the
 * full text, for instance as a title attribute.
 */
export function truncateForDisplay(
  value: string,
  limit: number = FOREIGN_TEXT_DISPLAY_LIMIT,
): { text: string; truncated: boolean } {
  const characters = Array.from(value);
  if (characters.length <= limit) return { text: value, truncated: false };
  return { text: `${characters.slice(0, limit).join("")}…`, truncated: true };
}

/**
 * The address as a link target, or null when it must stay text. Only `http:`
 * and `https:` qualify: `javascript:`, `data:`, `file:`, `ftp:` and anything
 * the URL parser cannot read are text. The returned value is the parsed
 * address (what the browser would open), never the raw string.
 */
export function safeExternalHref(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const cleaned = cleanForeignText(value);
  // A control character inside the address is not an address worth opening.
  if (cleaned === "" || cleaned !== value.trim()) return null;
  // An address that was cut for storage ends in "…": it is another page, or none.
  if (cleaned.endsWith("…")) return null;
  if (/\s/.test(cleaned)) return null;
  let url: URL;
  try {
    url = new URL(cleaned);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname === "") return null;
  // `https://bank.example@evil.example` reads like the first host and opens the second.
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}

/** Whether the address may be rendered as a link. */
export function isHttpUrl(value: string | null | undefined): boolean {
  return safeExternalHref(value) !== null;
}
