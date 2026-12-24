/**
 * How far one stored SERP list was actually checked (RANKH-115).
 *
 * A list that ends before the measurement depth says nothing about the
 * positions after its end: an own page missing from it is unknown, not lost.
 * Every reader (keyword list, history, trend, visibility, alerts, share view)
 * goes through `listCoverage`, so they all draw the line at the same place.
 *
 * A short list is still complete when it is the natural end of the results:
 * the total reported for the query (`se_results_count`) is not above the number
 * of results the list holds. A missing or zero total proves nothing. Only
 * reading decides this; the measurement stays stored as delivered.
 *
 * Old rows need this too: the lists of 2026-12-16/17 ended at 30 of 50 but
 * were stored as `ok` with `depth_fetched` 50. Their stored result count gives
 * the real end, so the stored measurement is read, never rewritten.
 *
 * Pure and framework-free.
 */
import { SERP_PAGE_SIZE, type SerpMeasurementStatus } from "./serp-measurement";

export type ListCoverageInput = {
  /** The day's measurement status; null when the day has no measurement row. */
  status: SerpMeasurementStatus | null;
  depthRequested: number | null;
  /** Gapless depth as stored. Rows from before RANKH-115 may overstate it. */
  depthFetched: number | null;
  /** Organic results stored for the day (`serp_rankings.result_count`); null when unknown. */
  resultCount: number | null;
  /** Total results reported for the query (`serp_rankings.se_results_count`). */
  seResultsCount: number | null;
};

export type ListCoverage = {
  /** The list reached the measurement depth: a missing own page is not in it. */
  complete: boolean;
  /**
   * Deepest position the list covers, capped at the measurement depth. Null
   * for a day measured before diagnostics existed: its depth was not recorded.
   */
  checkedDepth: number | null;
};

/**
 * The depth a list of `resultCount` organic results reached, in whole result
 * pages: Google often shows fewer than ten organic results on a page, so a
 * list of 46 has reached page five just like one of 50.
 */
export function depthOfResultCount(resultCount: number): number {
  return Math.ceil(Math.max(0, resultCount) / SERP_PAGE_SIZE) * SERP_PAGE_SIZE;
}

/**
 * Whether a stored list covers the measurement depth, and how deep it was
 * checked. `measurementDepth` is the depth the viewing account measures at
 * (see `serpDepthOfProject`); a list asked for less than that is
 * complete when it reached what was asked for.
 */
export function listCoverage(
  input: ListCoverageInput,
  measurementDepth: number,
): ListCoverage {
  const { status } = input;
  // Before diagnostics nothing about the depth was recorded; such a day
  // always counted as complete, and still does.
  if (status === null || status === "unknown_legacy") {
    return { complete: true, checkedDepth: null };
  }
  if (status === "failed" || status === "empty") {
    return { complete: false, checkedDepth: 0 };
  }

  let delivered = input.depthFetched ?? 0;
  if (input.resultCount !== null) {
    delivered = Math.min(delivered, depthOfResultCount(input.resultCount));
  }
  const target = Math.min(
    input.depthRequested ?? measurementDepth,
    measurementDepth,
  );
  // The list's own result count, not the whole pages it reached: 27 results of
  // a reported 29 leave two unseen. Not for a list with a failed page before
  // its end (gapless depth short of what it holds).
  const naturalEnd =
    input.resultCount !== null &&
    input.seResultsCount !== null &&
    input.seResultsCount > 0 &&
    input.seResultsCount <= input.resultCount &&
    delivered >= depthOfResultCount(input.resultCount);
  return delivered >= target || naturalEnd
    ? { complete: true, checkedDepth: target }
    : { complete: false, checkedDepth: delivered };
}

/** The own position is known: found in the list, or the list is complete. */
export function isPositionKnown(
  rank: number | null,
  coverage: ListCoverage,
): boolean {
  return rank !== null || coverage.complete;
}

/**
 * The status readers that classify by status (`isValidObservation`) should
 * use for the day: `ok` only when the list is complete.
 */
export function coverageStatus(
  coverage: ListCoverage,
): Exclude<SerpMeasurementStatus, "unknown_legacy" | "empty"> {
  if (coverage.complete) return "ok";
  return (coverage.checkedDepth ?? 0) > 0 ? "partial" : "failed";
}
