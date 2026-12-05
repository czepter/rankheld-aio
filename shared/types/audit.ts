/** Vocabulary of the site audit, shared by server and client. */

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
