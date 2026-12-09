/**
 * OnPage events: one entry per detected change, derived on read from the
 * check history (page checks, Core Web Vitals runs, sitemap fetches). Nothing
 * here is stored; the labels are chosen by the client from `kind`.
 */

export const ONPAGE_EVENT_PERIOD_DAYS = [7, 30, 90] as const;
export type OnpageEventPeriodDays = (typeof ONPAGE_EVENT_PERIOD_DAYS)[number];

export type OnpageEventSeverity = "err" | "warn" | "info";

export type OnpageEventCategory =
  "reachability" | "indexing" | "redirects" | "cwv" | "sitemaps" | "content";

export type OnpageEventKind =
  | "status-changed"
  | "status-flapping"
  | "recovered"
  | "noindex-set"
  | "noindex-removed"
  | "canonical-changed"
  | "robots-blocked"
  | "robots-allowed"
  | "redirect-target-changed"
  | "cwv-worse"
  | "cwv-better"
  | "sitemap-unreachable"
  | "sitemap-recovered"
  | "sitemap-changed"
  | "page-discovered"
  | "title-changed"
  | "title-removed";

export type CwvBucket = "good" | "needs-improvement" | "poor";
export type CwvMetric = "LCP" | "INP" | "CLS";

/** What changed. Which fields are set depends on the kind. */
export type OnpageEventData = {
  /** HTTP status, or "Fehler" when the check got no response. */
  statusFrom?: string;
  statusTo?: string;
  /** Flapping: the status the page was in at the latest change. */
  statusLast?: string;
  /** Recovery: when the page stopped answering, if the history shows it. */
  downSince?: string;
  /** Meta robots and X-Robots-Tag, as read. */
  robotsFrom?: string | null;
  robotsTo?: string | null;
  canonicalFrom?: string;
  canonicalTo?: string;
  titleFrom?: string;
  titleTo?: string;
  targetFrom?: string;
  targetTo?: string;
  metric?: CwvMetric;
  valueFrom?: number;
  valueTo?: number;
  bucketFrom?: CwvBucket;
  bucketTo?: CwvBucket;
  device?: "mobile" | "desktop";
  /** Sitemap fetch: HTTP-like reason, first failure of a series. */
  errorMessage?: string | null;
  failingSince?: string;
  added?: number;
  removed?: number;
  total?: number | null;
  /** A sample; `added` and `removed` hold the real counts. */
  addedUrls?: string[];
  removedUrls?: string[];
};

export type OnpageEvent = {
  id: string;
  kind: OnpageEventKind;
  category: OnpageEventCategory;
  severity: OnpageEventSeverity;
  /** A recovery counts as an info event that the reader wants to see apart. */
  recovery: boolean;
  /** ISO timestamp of the check that found it (the latest, for a series). */
  at: string;
  /** How many raw changes this row stands for. */
  count: number;
  /** Page cuid for page events, null for sitemap events. */
  pageCuid: string | null;
  /** Sitemap cuid for sitemap events, null for page events. */
  sitemapCuid: string | null;
  /** Page or sitemap URL. */
  url: string;
  data: OnpageEventData;
};

export type OnpageEventCounts = {
  total: number;
  err: number;
  warn: number;
  info: number;
  recoveries: number;
  pages: number;
  sitemaps: number;
};

export type OnpageEventsResponse = {
  days: OnpageEventPeriodDays;
  /** Newest first. Capped at `limit`; `counts` cover all events. */
  events: OnpageEvent[];
  counts: OnpageEventCounts;
  previousCounts: OnpageEventCounts;
  /** Day of the oldest check the timeline can draw on, or null. */
  earliestDataDate: string | null;
  /** Page groups the reader can filter by. */
  groups: Array<{ cuid: string; name: string }>;
  truncated: boolean;
};
