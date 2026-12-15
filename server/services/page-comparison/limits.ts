/** Comparisons a project may start per UTC day; each one is nine Lighthouse runs on the shared browser slot. */
export const PAGE_COMPARISON_DAILY_CAP = 5;

/** Queued and running comparisons of all projects; they execute one at a time. */
export const MAX_QUEUED_COMPARISONS = 10;

/** A running comparison without a live job and older than this is failed. */
export const STALE_RUNNING_MS = 6 * 60 * 60_000;

/** A fresh comparison may still wait for its job to be added; it is not an orphan before this age. */
export const ENQUEUE_GRACE_MS = 60_000;

export const RUN_DEADLINE_MS = 30 * 60_000;
export const FETCH_TIMEOUT_MS = 15_000;
export const LIGHTHOUSE_RUNS = 3;
export const PREVIEW_SERP_LIMIT = 20;

export function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}
