import type { PageSignals } from "#server/services/crawl/extract-page-signals";
import type {
  ComparisonBlockedReason,
  ComparisonFailedReason,
} from "~~/shared/types/page-comparison";

type Outcome =
  | { kind: "ok" }
  | { kind: "blocked"; reason: ComparisonBlockedReason }
  | { kind: "failed"; reason: ComparisonFailedReason };

const CHALLENGE_TEXT =
  /just a moment|attention required|checking your browser|verify you are human|bist du ein mensch|access denied|ddos protection|enable javascript and cookies/i;
const CHALLENGE_MARKUP = /cf-chl|challenge-platform|cf-browser-verification/i;
const URL_REFUSALS = new Set([
  "PRIVATE_IP_DETECTED",
  "INVALID_URL",
  "INVALID_SCHEME",
  "NO_HOSTNAME",
  "PORT_NOT_ALLOWED",
  "CREDENTIALS_IN_URL",
  "DNS_RESOLUTION_FAILED",
  "BLOCKED_HOST",
]);
const CHALLENGE_MAX_WORDS = 150;
const CHALLENGE_STATUSES = new Set([403, 429, 503]);
const BLOCKED_STATUSES = new Set([401, 403, 429, 451]);

function failedByError(code: string): Outcome {
  if (code === "ABORTED") return { kind: "failed", reason: "deadline" };
  if (code === "TIMEOUT") return { kind: "failed", reason: "timeout" };
  if (code === "HOSTNAME_NOT_FOUND" || code === "DNS_LOOKUP_ERROR") {
    return { kind: "failed", reason: "network" };
  }
  if (code === "REDIRECT_LOOP" || code === "TOO_MANY_REDIRECTS") {
    return { kind: "failed", reason: "redirect_loop" };
  }
  if (URL_REFUSALS.has(code)) return { kind: "blocked", reason: "url_refused" };
  return { kind: "failed", reason: "network" };
}

export function classifyFetch(i: {
  firstStatus: number | null;
  finalStatus: number | null;
  error: { code: string } | null;
  contentType: string | null;
  hasBody: boolean;
  signals: PageSignals | null;
  titleAndText: { title: string | null; text: string };
  rawHtmlHead: string;
}): Outcome {
  if (i.error) return failedByError(i.error.code);

  const status = i.finalStatus;
  if (status === null) return { kind: "failed", reason: "network" };

  const words = i.signals?.mainWordCount ?? 0;
  const challenged =
    words < CHALLENGE_MAX_WORDS &&
    (CHALLENGE_TEXT.test(
      `${i.titleAndText.title ?? ""} ${i.titleAndText.text}`,
    ) ||
      CHALLENGE_MARKUP.test(i.rawHtmlHead));
  if (CHALLENGE_STATUSES.has(status) && challenged) {
    return { kind: "blocked", reason: "bot_challenge" };
  }

  if (status >= 300 && status < 400)
    return { kind: "failed", reason: "http_3xx" };
  if (BLOCKED_STATUSES.has(status)) {
    return {
      kind: "blocked",
      reason: `http_${status}` as ComparisonBlockedReason,
    };
  }
  if (status === 404 || status === 410)
    return { kind: "failed", reason: "http_404" };
  if (status >= 400 && status < 500)
    return { kind: "failed", reason: "http_4xx" };
  if (status >= 500) return { kind: "failed", reason: "http_5xx" };
  if (status < 200) return { kind: "failed", reason: "network" };

  if (i.contentType !== null && !/html|xml/i.test(i.contentType)) {
    return { kind: "failed", reason: "not_html" };
  }
  if (!i.hasBody || !i.signals || i.signals.parseFailed) {
    return { kind: "failed", reason: "empty_page" };
  }
  if (challenged) return { kind: "blocked", reason: "bot_challenge" };
  if (words === 0) return { kind: "failed", reason: "empty_page" };
  return { kind: "ok" };
}
