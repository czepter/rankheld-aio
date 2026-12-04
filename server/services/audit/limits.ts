/** The fixed numbers of a site audit. */

export const AUDIT_USER_AGENT = "RankheldAudit/1.0 (+https://rankheld.io)";
/** Product tokens the audit reads in robots.txt, before `*`. */
export const AUDIT_ROBOTS_TOKENS = ["rankheldaudit", "rankheld"];

export const MIN_MAX_PAGES = 10;
export const MAX_MAX_PAGES = 10_000;
export const DEFAULT_MAX_PAGES = 50;
export const MAX_EXCLUDE_PATTERNS = 20;
export const MAX_EXCLUDE_PATTERN_LENGTH = 200;
/** Dropped URLs remembered, to count each once; the count stops there. */
export const MAX_DROPPED_COUNTED = 100_000;
/** Longer URLs are neither queued nor stored as link targets. */
export const MAX_URL_LENGTH = 2_000;

export const MAX_START_REDIRECTS = 5;
export const SITEMAP_MAX_DEPTH = 3;
export const SITEMAP_MAX_FILES = 300;

/** URLs a run keeps track of, and URLs it takes from sitemaps. */
export function urlCap(maxPages: number): number {
  return Math.min(Math.max(maxPages * 20, 500), 50_000);
}

export const REQUEST_INTERVAL_MS = 1_000;
export const REQUEST_TIMEOUT_MS = 10_000;
export const SITEMAP_TIMEOUT_MS = 30_000;
export const RENDER_TIMEOUT_MS = 60_000;
export const RETRY_AFTER_DEFAULT_MS = 30_000;
export const RETRY_AFTER_MAX_MS = 120_000;

export const REFUSED_IN_A_ROW_LIMIT = 3;
export const BLOCKED_IN_A_ROW_LIMIT = 3;
export const MAX_WAITED_MS = 2 * 3_600_000;
export const RUN_TIME_LIMIT_MS = 6 * 3_600_000;
export const MAX_RESUMES = 2;

export const HEARTBEAT_MS = 15_000;
/** A running run silent for this long has no worker any more. */
export const SILENT_AFTER_MS = 10 * 60_000;
/** Cancelling a run silent for this long ends it at once. */
export const NO_WORKER_AFTER_MS = 45_000;

function positiveFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const maxConcurrentRuns = () =>
  positiveFromEnv("AUDIT_MAX_CONCURRENT_RUNS", 2);
export const fullRunsKept = () => positiveFromEnv("AUDIT_FULL_RUNS_KEPT", 3);
export const maxRenderedPages = () =>
  positiveFromEnv("AUDIT_MAX_RENDERED_PAGES", 1_000);
