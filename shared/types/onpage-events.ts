/**
 * OnPage events: one entry per detected change, derived on read from the
 * check history (page checks, Core Web Vitals runs, sitemap fetches). Nothing
 * here is stored; the labels are chosen by the client from `kind`.
 */

import type { StructuredDataGroup } from "./structured-data";

export const ONPAGE_EVENT_PERIOD_DAYS = [7, 30, 90] as const;
export type OnpageEventPeriodDays = (typeof ONPAGE_EVENT_PERIOD_DAYS)[number];

export type OnpageEventSeverity = "err" | "warn" | "info";

export type OnpageEventCategory =
  | "reachability"
  | "indexing"
  | "redirects"
  | "cwv"
  | "sitemaps"
  | "content"
  | "structured-data"
  | "audit";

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
  | "title-removed"
  | "response-slower"
  | "response-faster"
  | "redirect-chain-longer"
  | "redirect-loop"
  | "redirect-loop-resolved"
  | "content-recovered"
  | "lighthouse-dropped"
  | "lighthouse-rose"
  | "cwv-run-failed"
  | "sitemap-page-conflict"
  | "sitemap-page-removed"
  | "audit-new-findings"
  | "content-shortened"
  | "content-changed"
  | "content-changed-many"
  | "meta-description-changed"
  | "meta-description-removed"
  | "h1-changed"
  | "h1-removed"
  | "h1-multiple"
  | "images-missing-alt"
  | "internal-links-dropped"
  | "frame-changed"
  | "canonical-header-changed"
  | "content-type-changed"
  | "rendering-changed"
  | "page-truncated"
  | "page-untruncated"
  | "page-grown"
  | "heading-structure-changed"
  | "google-index-lost"
  | "google-index-gained"
  | "google-index-reason-changed"
  | "google-canonical-changed"
  | "rich-result-issues-new"
  | "rich-result-issues-resolved"
  | "gsc-sitemap-errors"
  | "gsc-sitemap-warnings"
  | "gsc-sitemap-errors-resolved"
  | "structured-data-new-issues";

/** A rich-result problem Google reported, as an event lists it. */
export type OnpageRichResultIssue = {
  type: string;
  severity: "ERROR" | "WARNING";
  message: string;
};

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
  /** Response time medians, in milliseconds. */
  msFrom?: number;
  msTo?: number;
  /** Redirects on the way to the page. */
  chainFrom?: number;
  chainTo?: number;
  /** Lighthouse: which score, and its value before and after. */
  scoreMetric?: "performance" | "seo";
  scoreFrom?: number;
  scoreTo?: number;
  /** "404", "Weiterleitung" or "noindex": what a page in a sitemap is. */
  conflict?: string;
  metaFrom?: string;
  metaTo?: string;
  h1From?: string[];
  h1To?: string[];
  contentTypeFrom?: string;
  contentTypeTo?: string;
  /** "static" or "dynamic": how the project's pages are rendered. */
  renderingFrom?: string;
  renderingTo?: string;
  bytesFrom?: number;
  bytesTo?: number;
  /** Heading levels in document order, "1223" for H1 H2 H2 H3. */
  headingFrom?: string;
  headingTo?: string;
  /** Redirect loop: the URLs round the cycle, and whether only the hop limit was hit. */
  cycle?: string[];
  hopLimit?: boolean;
  /** Content recovery: the words before the drop. */
  wordsBefore?: number;
  /** Main content words (or links, images) before and after. */
  wordsFrom?: number;
  wordsTo?: number;
  /** Many pages: the words every one of them gained (negative: lost). */
  wordsDelta?: number;
  linksFrom?: number;
  linksTo?: number;
  imagesFrom?: number;
  imagesTo?: number;
  /** Rows that stand for many pages: how many changed, how many were checked. */
  pages?: number;
  pagesChecked?: number;
  /** Frame links, summed over the changed pages. */
  frameLinksFrom?: number;
  frameLinksTo?: number;
  /** Audit run the findings belong to, with the new findings by severity. */
  auditRunCuid?: string;
  newCritical?: number;
  newWarning?: number;
  newInfo?: number;
  /** Which structured data group the new issues belong to. */
  structuredFeature?: StructuredDataGroup;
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
  /* Search Console: Google's index status of a page (URL Inspection). */
  /** Google's coverage state in English, as sent; the client words it. */
  coverageFrom?: string | null;
  coverageTo?: string | null;
  googleCanonicalFrom?: string;
  googleCanonicalTo?: string;
  /** Rich results: how many problems, and up to five of the new ones. */
  issueCount?: number;
  newIssues?: OnpageRichResultIssue[];
  /** Search Console sitemap counts before and after, as Google reports them. */
  countFrom?: number;
  countTo?: number;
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
