/**
 * How far one stored SERP list was actually checked (RANKH-115).
 *
 * A list that ends before the measurement depth says nothing about the
 * positions after its end: an own page missing from it is unknown, not lost,
 * unless the list reached Platz 30 (below).
 * Every reader (keyword list, history, trend, visibility, alerts, share view)
 * goes through `listCoverage`, so they all draw the line at the same place.
 *
 * A short list is still complete when it is the natural end of the results:
 * the total reported for the query (`se_results_count`) is not above the number
 * of results the list holds. A missing or zero total proves nothing. Only
 * reading decides this; the measurement stays stored as delivered.
 *
 * A list that ends without a hole at position 30 or later counts as measured
 * too (RANKH-169, ADR-016), even when the measurement depth is 50: Google
 * often stops there. A domain missing from it is not found in the top
 * `checkedDepth`, not unknown. Such a list is `complete`, not `fullDepth`:
 * alerts and the paid recheck still only trust a list that reached the depth
 * the project measures at, or its natural end.
 *
 * Old rows need this too: the lists of 2026-12-16/17 ended at 30 of 50 but
 * were stored as `ok` with `depth_fetched` 50. Their stored result count gives
 * the real end, so the stored measurement is read, never rewritten.
 *
 * Pure and framework-free.
 */
import { SERP_PAGE_SIZE, type SerpMeasurementStatus } from "./serp-measurement";

/**
 * A gapless list that reached this depth counts as measured, though shorter
 * than the measurement depth (RANKH-169).
 */
export const SHORT_LIST_MEASURED_DEPTH = 30;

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
  /**
   * Result pages that failed before the list's end (`serp_measurements.
   * failed_pages`); undefined when the reader does not have them. Only the
   * result count can tell a hole then.
   */
  failedPages?: readonly number[] | null;
};

export type ListCoverage = {
  /**
   * The day counts as measured: the list reached the measurement depth, its
   * natural end, or position 30 without a hole. A missing own page is not in
   * the top `checkedDepth`.
   */
  complete: boolean;
  /**
   * Stricter than `complete`: the list reached the measurement depth or its
   * natural end. Alerts and the miss recheck go by this: a short list gets no
   * recheck, so a loss read from it would be unconfirmed (RANKH-169).
   */
  fullDepth: boolean;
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
    return { complete: true, fullDepth: true, checkedDepth: null };
  }
  if (status === "failed" || status === "empty") {
    return { complete: false, fullDepth: false, checkedDepth: 0 };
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
  const holeByCount =
    input.resultCount !== null &&
    delivered < depthOfResultCount(input.resultCount);
  const naturalEnd =
    !holeByCount &&
    input.resultCount !== null &&
    input.seResultsCount !== null &&
    input.seResultsCount > 0 &&
    input.seResultsCount <= input.resultCount;
  if (delivered >= target || naturalEnd) {
    return { complete: true, fullDepth: true, checkedDepth: target };
  }
  // A recorded failed page counts here too: the result count alone misses a
  // hole when the pages around it held fewer than ten organic results.
  const hole = holeByCount || (input.failedPages?.length ?? 0) > 0;
  const measured =
    !hole && delivered >= Math.min(target, SHORT_LIST_MEASURED_DEPTH);
  return { complete: measured, fullDepth: false, checkedDepth: delivered };
}

/** The own position is known: found in the list, or the list is complete. */
export function isPositionKnown(
  rank: number | null,
  coverage: Pick<ListCoverage, "complete" | "checkedDepth">,
): boolean {
  return rank !== null || coverage.complete;
}

/**
 * The strict reading for alerts and the miss recheck: a missing own page is a
 * loss only in a list that reached the measurement depth or its natural end.
 */
export function isLossConfirmable(
  rank: number | null,
  coverage: Pick<ListCoverage, "fullDepth">,
): boolean {
  return rank !== null || coverage.fullDepth;
}

/**
 * The status readers that classify by status (`isValidObservation`) should
 * use for the day: `ok` only when the list is complete.
 */
export function coverageStatus(
  coverage: Pick<ListCoverage, "complete" | "checkedDepth">,
): Exclude<SerpMeasurementStatus, "unknown_legacy" | "empty"> {
  if (coverage.complete) return "ok";
  return (coverage.checkedDepth ?? 0) > 0 ? "partial" : "failed";
}
