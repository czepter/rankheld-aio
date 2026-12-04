/**
 * Recognises answers that keep a crawler out. The markers come from the known
 * shape of common challenge pages and were not verified against live ones.
 */

export type BlockKind = "forbidden" | "challenge";

const SCRIPT_MARKERS = [
  "window._cf_chl_opt",
  "/cdn-cgi/challenge-platform/h/",
  "_incapsula_resource",
  "sucuri_cloudproxy_js",
  "/.well-known/ddos-guard/",
  "awswafintegration",
  "geo.captcha-delivery.com",
  "px-captcha",
];

const CHALLENGE_TITLE =
  // The attributes are bounded: unbounded, a page of "<title" without ">"
  // costs the square of its length.
  /<title[^>]{0,200}>\s*(?:just a moment|attention required|checking your browser|ddos-guard|access denied|please wait|are you a robot|security check|verify(?:ing)? (?:that )?you are (?:a )?human|one moment, please)/i;

/** A challenge page is small; nothing further down is looked at. */
const SCANNED_LENGTH = 100_000;

/** Whether the headers alone say the request was held back. */
export function isMitigated(headers: Headers): boolean {
  return (
    headers.get("cf-mitigated")?.toLowerCase() === "challenge" ||
    ["challenge", "captcha"].includes(
      headers.get("x-amzn-waf-action")?.toLowerCase() ?? "",
    )
  );
}

export function classifyBlocked(response: {
  status: number;
  headers: Headers;
  body: Buffer | null;
}): BlockKind | null {
  const { status, headers, body } = response;
  if (isMitigated(headers)) return "challenge";

  const text = body?.subarray(0, SCANNED_LENGTH).toString("utf8") ?? "";
  const lower = text.toLowerCase();
  const marked = SCRIPT_MARKERS.some((marker) =>
    lower.includes(marker.toLowerCase()),
  );
  const titled = CHALLENGE_TITLE.test(text);

  if (status === 401 || status === 403) {
    return marked ? "challenge" : "forbidden";
  }
  // On an error or "accepted" status one sign is enough; a normal page needs
  // both, as an article may well be called "Please wait".
  if (status === 202 || status === 429 || status === 503) {
    return marked || titled ? "challenge" : null;
  }
  return status === 200 && marked && titled ? "challenge" : null;
}
