import type {
  InspectionDiffField,
  InspectionTargetResult,
  UrlInspectionRecord,
} from "~~/shared/types/inspection";
import { comparableUrl } from "./page-detail-model";

/**
 * Google's words from Search Console, set in German. Google sends English
 * strings; a state that is not known here is shown as sent.
 */

/** Quotes in Google's strings come as ' or ’; matched as one. */
const normalizeQuotes = (value: string) =>
  value.replace(/[‘’‚′`´]/g, "'").trim();

export const COVERAGE_LABELS: Record<string, string> = {
  "submitted and indexed": "Gesendet und indexiert",
  "indexed, not submitted in sitemap": "Indexiert, nicht in Sitemap gesendet",
  "indexed, though blocked by robots.txt":
    "Indexiert, obwohl durch robots.txt blockiert",
  "page with redirect": "Seite mit Weiterleitung",
  "excluded by 'noindex' tag": "Ausgeschlossen durch „noindex“-Tag",
  "blocked by robots.txt": "Durch robots.txt blockiert",
  "not found (404)": "Nicht gefunden (404)",
  "soft 404": "Soft 404",
  "server error (5xx)": "Serverfehler (5xx)",
  "redirect error": "Weiterleitungsfehler",
  "crawled - currently not indexed": "Gecrawlt, zurzeit nicht indexiert",
  "discovered - currently not indexed":
    "Von Google entdeckt, zurzeit nicht indexiert",
  "duplicate without user-selected canonical":
    "Duplikat, ohne eigene Canonical-Angabe",
  "duplicate, google chose different canonical than user":
    "Duplikat, Google hat eine andere Seite gewählt",
  "alternate page with proper canonical tag":
    "Alternative Seite mit richtigem kanonischen Tag",
  "blocked due to unauthorized request (401)":
    "Aufgrund einer nicht autorisierten Anfrage blockiert (401)",
  "blocked due to access forbidden (403)":
    "Aufgrund von verbotenem Zugriff blockiert (403)",
  "blocked due to other 4xx issue":
    "Aufgrund eines anderen 4xx-Problems blockiert",
  "url is unknown to google": "URL ist Google nicht bekannt",
};

/**
 * The message key of a known coverage state, its English words joined by "_";
 * null when Google sends something new.
 */
export function coverageKey(state: string): string | null {
  const known = normalizeQuotes(state).toLowerCase();
  return known in COVERAGE_LABELS ? slug(known) : null;
}

export const slug = (value: string) =>
  value
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();

/** The name of a coverage state in the page's language; the raw string when it is not known. */
export function coverageLabel(
  state: string | null | undefined,
  t: (key: string) => string,
): string {
  if (!state) return t("googleIndex.values.unknownLower");
  const key = coverageKey(state);
  return key ? t(`googleIndex.coverage.${key}`) : state;
}

const RICH_RESULT_KEYS: Record<string, string> = {
  breadcrumbs: "breadcrumbs",
  "product snippets": "productSnippets",
  "merchant listings": "merchantListings",
  faq: "faq",
  "review snippets": "reviewSnippets",
};

/** The name of a rich result type in the page's language; the raw string when not known. */
export function richResultLabel(
  type: string,
  t: (key: string) => string,
): string {
  const key = RICH_RESULT_KEYS[type.trim().toLowerCase()];
  return key ? t(`googleIndex.richTypes.${key}`) : type;
}

/** One word per verdict, the same on the list and the detail. */
export type GoogleStatus = "indexed" | "notIndexed" | "error" | "unknown";

export function googleStatus(verdict: string | null | undefined): GoogleStatus {
  if (verdict === "PASS" || verdict === "PARTIAL") return "indexed";
  if (verdict === "NEUTRAL") return "notIndexed";
  return verdict === "FAIL" ? "error" : "unknown";
}

export const GOOGLE_STATUS_TONE = {
  indexed: "ok",
  notIndexed: "warn",
  error: "bad",
  unknown: "neutral",
} as const satisfies Record<GoogleStatus, string>;

const INSPECTION_VALUES = {
  crawledAs: ["MOBILE", "DESKTOP"],
  pageFetchState: [
    "SUCCESSFUL",
    "SOFT_404",
    "BLOCKED_ROBOTS_TXT",
    "NOT_FOUND",
    "ACCESS_DENIED",
    "SERVER_ERROR",
    "REDIRECT_ERROR",
    "ACCESS_FORBIDDEN",
    "BLOCKED_4XX",
    "INTERNAL_CRAWL_ERROR",
    "INVALID_URL",
  ],
  robotsTxtState: ["ALLOWED", "DISALLOWED"],
  indexingState: [
    "INDEXING_ALLOWED",
    "BLOCKED_BY_META_TAG",
    "BLOCKED_BY_HTTP_HEADER",
    "BLOCKED_BY_ROBOTS_TXT",
  ],
} as const;

export type InspectionValueField = keyof typeof INSPECTION_VALUES;

/**
 * The words for one of Google's enum values. An unspecified one reads as
 * unknown, a value that is new to us is shown as sent.
 */
export function inspectionValue(
  t: (key: string) => string,
  field: InspectionValueField,
  value: string | null | undefined,
): string {
  if (!value || value.endsWith("_UNSPECIFIED"))
    return t("googleIndex.values.unknown");
  return (INSPECTION_VALUES[field] as readonly string[]).includes(value)
    ? t(`googleIndex.values.${field}.${value}`)
    : value;
}

/** Google chose another address than the one the page declares (or has). */
export function canonicalDiffers(
  inspection: Pick<
    UrlInspectionRecord,
    "googleCanonical" | "userCanonical" | "url"
  >,
): boolean {
  const { googleCanonical, userCanonical, url } = inspection;
  if (!googleCanonical) return false;
  return comparableUrl(googleCanonical) !== comparableUrl(userCanonical ?? url);
}

export type InspectionChange = {
  field: InspectionDiffField;
  /** The inspection that first showed the new value, ISO. */
  at: string;
  from: string | null;
  to: string | null;
};

export type InspectionHistory = {
  changes: InspectionChange[];
  /** The oldest inspection, when the list reaches back to it. */
  first: UrlInspectionRecord | null;
  /** Inspections that changed nothing and are left out. */
  unchanged: number;
};

/** In the order the rows of one inspection are listed. */
const HISTORY_FIELDS = [
  ["coverage_state", "coverageState"],
  ["verdict", "verdict"],
  ["google_canonical", "googleCanonical"],
  ["user_canonical", "userCanonical"],
  ["indexing_state", "indexingState"],
  ["robots_txt_state", "robotsTxtState"],
  ["page_fetch_state", "pageFetchState"],
] as const;

/** `records` are newest first, as the history route sends them. */
export function inspectionHistory(
  records: UrlInspectionRecord[],
  complete: boolean,
): InspectionHistory {
  const changes: InspectionChange[] = [];
  const first = complete ? (records.at(-1) ?? null) : null;
  let unchanged = 0;
  records.forEach((record, index) => {
    const older = records[index + 1];
    if (record === first) return;
    if (record.changedFields.length === 0) {
      unchanged += 1;
      return;
    }
    for (const [field, property] of HISTORY_FIELDS) {
      if (!record.changedFields.includes(field)) continue;
      changes.push({
        field,
        at: record.inspectedAt,
        from: older?.[property] ?? null,
        to: record[property],
      });
    }
  });
  return { changes, first, unchanged };
}

export type InspectionProblem =
  | "timeout"
  | "permission"
  | "rejected"
  | "outside"
  | "unknownPage"
  | "day"
  | "minute"
  | "reauth";

/** Why a target of a check has no answer; null when it has one. */
export function inspectionProblem(
  result: Pick<InspectionTargetResult, "status" | "messageKey">,
): InspectionProblem | null {
  switch (result.status) {
    case "ok":
      return null;
    case "outside_property":
      return "outside";
    case "unknown_page":
      return "unknownPage";
    case "quota_exceeded":
      return result.messageKey === "urlInspection.quotaMinute"
        ? "minute"
        : "day";
    case "reauth_required":
      return "reauth";
    case "failed":
      if (result.messageKey === "urlInspection.timeout") return "timeout";
      return result.messageKey === "urlInspection.permissionDenied"
        ? "permission"
        : "rejected";
  }
}

/** The chip of a problem and what can be done about it from where it shows. */
export const INSPECTION_PROBLEMS = {
  timeout: { chip: "error", tone: "bad", retry: true },
  permission: { chip: "error", tone: "bad", retry: false },
  rejected: { chip: "error", tone: "bad", retry: true },
  outside: { chip: "notChecked", tone: "neutral", retry: false },
  unknownPage: { chip: "notChecked", tone: "neutral", retry: false },
  day: { chip: "quota", tone: "warn", retry: false },
  minute: { chip: "quota", tone: "warn", retry: true },
  reauth: { chip: "connection", tone: "warn", retry: false },
} as const satisfies Record<
  InspectionProblem,
  { chip: string; tone: string; retry: boolean }
>;

/** A check that brought no answer, and when it was made. */
export type GoogleCheckFailure = { problem: InspectionProblem; at: string };

/** What one page of a check came to, as the line under its row says. */
export type InspectionLine =
  | { kind: "loading" }
  | {
      kind: "answer";
      verdict: string | null;
      coverageState: string | null;
      /** Of the check before, worded; null when there was none. */
      previousDate: string | null;
      changed: boolean;
    }
  | { kind: "problem"; problem: InspectionProblem };
