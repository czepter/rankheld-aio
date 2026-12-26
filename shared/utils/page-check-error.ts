/**
 * Why a page status check got no usable answer, as stored in
 * `page_state_events.error_message`: a code, never the text of the failure,
 * which can name hosts and addresses of the network the check ran in. Text is
 * made from the code where it is shown, in the reader's language.
 */
export const PAGE_CHECK_ERROR_CODES = [
  "INVALID_URL",
  "INVALID_SCHEME",
  "NO_HOSTNAME",
  "CREDENTIALS_IN_URL",
  "PORT_NOT_ALLOWED",
  "HOSTNAME_NOT_FOUND",
  "DNS_LOOKUP_ERROR",
  "DNS_RESOLUTION_FAILED",
  "PRIVATE_IP_DETECTED",
  "TIMEOUT",
  "ABORTED",
  "FETCH_FAILED",
  "TOO_MANY_REDIRECTS",
  "REDIRECT_LOOP",
  "INVALID_STATUS",
  "CHECK_FAILED",
] as const;

export type PageCheckErrorCode = (typeof PAGE_CHECK_ERROR_CODES)[number];

const KNOWN: ReadonlySet<string> = new Set(PAGE_CHECK_ERROR_CODES);

const isCode = (value: string): value is PageCheckErrorCode => KNOWN.has(value);

/**
 * What a check stores for a failure with this code. A redirect loop keeps the
 * URL it came back to, which the loop events draw: that URL passed the address
 * check, so it is one the site itself points to.
 */
export function storedPageCheckError(
  code: string,
  loopUrl?: string | null,
): string {
  if (code === "REDIRECT_LOOP" && loopUrl) return `REDIRECT_LOOP ${loopUrl}`;
  return isCode(code) ? code : "FETCH_FAILED";
}

/**
 * Free text stored before codes, read by its wording. The text itself is never
 * passed on.
 */
const LEGACY: ReadonlyArray<[RegExp, PageCheckErrorCode]> = [
  [/redirect loop/i, "REDIRECT_LOOP"],
  [/too many redirects/i, "TOO_MANY_REDIRECTS"],
  [/timed out|timeout/i, "TIMEOUT"],
  [/aborted/i, "ABORTED"],
  [/private or reserved/i, "PRIVATE_IP_DETECTED"],
  [/hostname not found|ENOTFOUND/i, "HOSTNAME_NOT_FOUND"],
  [/no addresses/i, "DNS_RESOLUTION_FAILED"],
  [/dns/i, "DNS_LOOKUP_ERROR"],
  [/invalid http status/i, "INVALID_STATUS"],
  [/invalid url/i, "INVALID_URL"],
  [/invalid scheme/i, "INVALID_SCHEME"],
  [/no hostname/i, "NO_HOSTNAME"],
  [/user name or password/i, "CREDENTIALS_IN_URL"],
  [/port .* not allowed/i, "PORT_NOT_ALLOWED"],
  [/fetch|ECONN|socket|network/i, "FETCH_FAILED"],
];

/** The code of a stored failure, new or old; null when there is none. */
export function pageCheckErrorCode(
  stored: string | null | undefined,
): PageCheckErrorCode | null {
  const text = stored?.trim();
  if (!text) return null;
  const first = text.split(/\s/, 1)[0]!;
  if (isCode(first)) return first;
  return LEGACY.find(([pattern]) => pattern.test(text))?.[1] ?? "CHECK_FAILED";
}
