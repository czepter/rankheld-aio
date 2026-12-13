/** Vocabulary of the site audit, shared by server and client. */

import type { AuditLighthouseSummary } from "./lighthouse";
import type { StructuredDataSummary } from "./structured-data";

export type AuditRunStatus =
  "queued" | "running" | "completed" | "blocked" | "failed" | "cancelled";

export type AuditStopReason =
  | "finished"
  | "page_limit"
  | "time_limit"
  | "rate_limited"
  | "render_limit"
  | "blocked"
  | "cancelled"
  | "worker_restart"
  | "error";

export type AuditTrigger = "manual" | "schedule";

export type AuditPageSource = "start" | "sitemap" | "link" | "redirect";

export type AuditCrawlResult =
  | "fetched"
  | "redirected"
  | "error_http"
  | "error_network"
  | "blocked"
  | "rate_limited"
  | "non_html";

export type AuditHostRefusal = "no_property" | "host_not_covered";

/** Why a run was `blocked`, or why a `failed` run was refused. */
export type AuditBlockReason =
  | AuditHostRefusal
  | "forbidden"
  | "challenge"
  | "robots_disallowed"
  | "robots_unreachable";

export type AuditOptions = {
  startUrl: string;
  maxPages: number;
  lighthouse: "off" | "auto";
  renderJavascript: boolean;
  excludePaths: string[];
};

export type AuditScheduleFrequency = "weekly" | "monthly";

export type AuditRecentUrl = {
  url: string;
  crawl_result: AuditCrawlResult;
  status_code: number | null;
};

/* What the audit endpoints answer, as the client reads it. */

export type AuditSeverity = "critical" | "warning" | "info";

/** Findings of one run, kept after the findings themselves are removed. */
export type AuditFindingCounts = {
  total: number;
  bySeverity: Record<AuditSeverity, number>;
  byCheck: Record<string, number>;
};

export type AuditChange = {
  new: number;
  open: number;
  fixed: number;
  /** Not found this time because the URL was not looked at again. */
  notRechecked: number;
};

/** Against the previous completed run, computed when the run ends. */
export type AuditComparison = {
  previousRun: string;
  previousStartedAt: string | null;
  /** What the previous run counted, for the deltas of the numbers. */
  previousPages: number;
  previousBySeverity: Record<AuditSeverity, number>;
  totals: AuditChange;
  byCheck: Record<string, AuditChange>;
};

export type AuditSummary = {
  pages: number;
  pagesFailed: number;
  byResult: Record<string, number>;
  byStatusClass: Record<string, number>;
  maxClickDepth: number | null;
  renderedPages: number;
  durationMs: number;
  /** Of the 2xx responses. */
  avgResponseTimeMs?: number | null;
  /** Missing on runs that were never evaluated. */
  findings?: AuditFindingCounts;
  comparison?: AuditComparison;
  /** Only on runs that measured pages with Lighthouse. */
  lighthouse?: AuditLighthouseSummary;
};

export type AuditRunDto = {
  cuid: string;
  status: AuditRunStatus;
  stopReason: AuditStopReason | null;
  trigger: AuditTrigger;
  options: AuditOptions;
  startUrl: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancelRequestedAt: string | null;
  pagesCrawled: number;
  pagesFailed: number;
  urlsSkippedRobots: number;
  urlsSkippedExcluded: number;
  urlsDropped: number;
  frontierRemaining: number;
  renderedPages: number;
  isComplete: boolean;
  blockReason: AuditBlockReason | null;
  errorMessage: string | null;
  summary: AuditSummary | null;
  prunedAt: string | null;
};

export type AuditRunList = {
  runs: AuditRunDto[];
  nextCursor: string | null;
  renderAvailable: boolean;
  defaultStartUrl: string;
};

export type AuditPageFinding = {
  checkId: string;
  severity: AuditSeverity;
  value: Record<string, unknown>;
};

export type AuditPageDto = {
  id: number;
  url: string;
  crawlResult: AuditCrawlResult;
  statusCode: number | null;
  title: string | null;
  metaDescription: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  h1Count: number | null;
  wordCount: number | null;
  imageCount: number | null;
  imagesMissingAlt: number | null;
  responseTimeMs: number | null;
  clickDepth: number | null;
  inboundInternalLinks: number;
  structuredData: StructuredDataSummary | null;
  /** The project's own page of this URL, when it is known. */
  pageCuid: string | null;
  clicks28d: number | null;
  findings: AuditPageFinding[];
};

export type AuditPageList = {
  pages: AuditPageDto[];
  total: number;
  nextCursor: number | null;
};

/** Filters of the pages of a run. */
export type AuditPageQuery = {
  q?: string;
  status?: number;
  result?: AuditCrawlResult;
  missingAlt?: boolean;
  /** Under 150, 150 to 500, over 500. */
  words?: "thin" | "medium" | "long";
  slow?: boolean;
};

export type AuditCheckSummary = {
  checkId: string;
  severity: AuditSeverity;
  count: number;
  /** The three are null without a previous run to compare with. */
  new: number | null;
  open: number | null;
  fixed: number | null;
  clicks28d: number | null;
};

export type AuditCheckList = {
  checks: AuditCheckSummary[];
  pruned: boolean;
  /** Runs from before the checks existed were never judged. */
  evaluated: boolean;
};

export type AuditFindingDto = {
  checkId: string;
  severity: AuditSeverity;
  url: string;
  value: Record<string, unknown>;
  change: "new" | "open" | null;
  pageCuid: string | null;
  pageUrl: string | null;
  clicks28d: number | null;
  /** The nightly check got a 2xx after the run. */
  resolved: { at: string; status: number } | null;
};

export type AuditFindingList = {
  findings: AuditFindingDto[];
  total: number;
  nextCursor: number | null;
};

export type AuditScheduleDto = {
  enabled: boolean;
  frequency: AuditScheduleFrequency;
  options: AuditOptions;
  notifyOnNewCritical: boolean;
  /** Mail when a scheduled run makes any check of any page worse. */
  notifyOnWorsening: boolean;
  nextRunAt: string;
  lastSkipReason: string | null;
  lastSkippedAt: string | null;
};
