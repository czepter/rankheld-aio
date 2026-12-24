/**
 * SERP measurement diagnostics — status + reached depth of one measurement.
 *
 * A measurement is "ok" only when the full requested depth was fetched without
 * a gap. `depthFetched` is the GAPLESS depth counted from position 1: if page 2
 * fails and page 3 succeeds it stays 10, not 30. Only that makes an absent own
 * domain mean "not ranking within the depth" instead of "not measured".
 *
 * Pure and framework-free: used by the import path, the admin MCP tools and the
 * chart aggregation, so every reader applies the same rule.
 */

/** Organic results per Google result page. */
export const SERP_PAGE_SIZE = 10;

export const SERP_MEASUREMENT_STATUSES = [
  "ok",
  "partial",
  "failed",
  "empty",
] as const;

/** `unknown_legacy` marks pre-diagnostics history; it is never written fresh. */
export type SerpMeasurementStatus =
  (typeof SERP_MEASUREMENT_STATUSES)[number] | "unknown_legacy";

export const SERP_MEASUREMENT_ERROR_CODES = [
  "timeout",
  "rate_limited",
  "captcha_or_blocked",
  "provider_error",
  "empty_response",
  "parse_error",
  "unknown",
] as const;

export type SerpMeasurementErrorCode =
  (typeof SERP_MEASUREMENT_ERROR_CODES)[number];

export type MeasurementClassification = {
  status: Exclude<SerpMeasurementStatus, "unknown_legacy">;
  depthRequested: number;
  depthFetched: number;
  pagesRequested: number;
  pagesOk: number;
  failedPages: number[];
};

export function pagesForDepth(depthRequested: number): number {
  return Math.max(1, Math.ceil(depthRequested / SERP_PAGE_SIZE));
}

/**
 * Status and gapless depth from per-page outcomes.
 *
 * `failedPages` are 1-based page numbers. `empty` marks an HTTP-successful
 * response without a single organic result — suspicious, so it is treated like
 * a failure: depth 0 and every page counted as failed.
 */
export function classifyMeasurement(input: {
  depthRequested: number;
  failedPages: readonly number[];
  empty?: boolean;
  /** Depth the result list reached; less than requested when it ends early. */
  deliveredDepth?: number;
}): MeasurementClassification {
  const depthRequested = Math.max(1, Math.floor(input.depthRequested));
  const pagesRequested = pagesForDepth(depthRequested);
  const allPages = Array.from({ length: pagesRequested }, (_, i) => i + 1);

  if (input.empty) {
    return {
      status: "empty",
      depthRequested,
      depthFetched: 0,
      pagesRequested,
      pagesOk: 0,
      failedPages: allPages,
    };
  }

  const failedPages = [
    ...new Set(input.failedPages.filter((p) => p >= 1 && p <= pagesRequested)),
  ].sort((a, b) => a - b);
  const failed = new Set(failedPages);

  let contiguous = 0;
  while (contiguous < pagesRequested && !failed.has(contiguous + 1)) {
    contiguous += 1;
  }
  const deliveredDepth = Math.min(
    depthRequested,
    input.deliveredDepth ?? depthRequested,
  );
  const depthFetched = Math.min(deliveredDepth, contiguous * SERP_PAGE_SIZE);

  const status: MeasurementClassification["status"] =
    depthFetched >= depthRequested
      ? "ok"
      : depthFetched > 0
        ? "partial"
        : "failed";

  return {
    status,
    depthRequested,
    depthFetched,
    pagesRequested,
    pagesOk: pagesForDepth(deliveredDepth) - failedPages.length,
    failedPages,
  };
}

/**
 * A list that ended before the requested depth without a hole. Nothing failed,
 * so asking again would only buy the same list (RANKH-115).
 */
export function isShortList(measurement: {
  status: string;
  failedPages?: readonly number[] | null;
}): boolean {
  return (
    measurement.status === "partial" && measurement.failedPages?.length === 0
  );
}

/**
 * Failed pages inferred from an organic result list.
 *
 * DataForSEO answers one task per keyword and unit, not one request per page,
 * so a page failure is only visible as a HOLE: ranks on a later page exist but
 * a page before it carries none. A trailing run of empty pages is NOT reported
 * here; `deliveredDepth` in `classifyMeasurement` records where the list ended.
 */
export function inferFailedPages(
  ranks: readonly number[],
  depthRequested: number,
): number[] {
  const pagesRequested = pagesForDepth(depthRequested);
  const present = new Set<number>();
  for (const rank of ranks) {
    if (!Number.isFinite(rank) || rank < 1) continue;
    present.add(Math.ceil(rank / SERP_PAGE_SIZE));
  }

  let lastPageWithItems = 0;
  for (let page = pagesRequested; page >= 1; page -= 1) {
    if (present.has(page)) {
      lastPageWithItems = page;
      break;
    }
  }

  const failed: number[] = [];
  for (let page = 1; page < lastPageWithItems; page += 1) {
    if (!present.has(page)) failed.push(page);
  }
  return failed;
}

/**
 * Normalised error code for a DataForSEO task status.
 * Terminal failures only — callers must filter in-flight codes first with
 * `isTaskInFlight`.
 */
export function normalizeProviderError(
  statusCode: number | null,
  message: string,
): SerpMeasurementErrorCode {
  const text = message.toLowerCase();
  if (/captcha|blocked|forbidden/.test(text)) return "captcha_or_blocked";
  if (/time(d)?[ -]?out|deadline/.test(text)) return "timeout";
  if (/rate.?limit|too many requests|throttl/.test(text)) return "rate_limited";
  if (statusCode === null) return "unknown";
  if (statusCode === 40202 || statusCode === 40209 || statusCode === 42900) {
    return "rate_limited";
  }
  if (statusCode === 50400 || statusCode === 50401 || statusCode === 50402) {
    return "timeout";
  }
  if (statusCode >= 40000 && statusCode < 60000) return "provider_error";
  return "unknown";
}

/** DataForSEO 40601 "Task Handed" / 40602 "Task In Queue": not an outcome yet. */
export function isTaskInFlight(statusCode: number | null): boolean {
  return statusCode === 40601 || statusCode === 40602;
}

/** Statuses whose absent own domain legitimately means "not ranking". */
export function isConclusiveMeasurement(
  status: SerpMeasurementStatus,
): boolean {
  return status === "ok";
}

/**
 * A measurement carries a usable own-domain observation when it is complete,
 * or partial with a hit inside the fetched depth. A partial miss is UNKNOWN.
 */
export function isValidObservation(
  status: SerpMeasurementStatus,
  hasHit: boolean,
): boolean {
  if (status === "ok") return true;
  if (status === "partial") return hasHit;
  return false;
}

export type SerpFeatureSummary = {
  ai_overview: boolean;
  local_pack: boolean;
  featured_snippet: boolean;
  organic_count: number;
};

export function summarizeSerpFeatures(
  features: readonly string[],
  organicCount: number,
): SerpFeatureSummary {
  const set = new Set(features);
  return {
    ai_overview: set.has("ai_overview"),
    local_pack: set.has("local_pack"),
    featured_snippet: set.has("featured_snippet"),
    organic_count: organicCount,
  };
}
