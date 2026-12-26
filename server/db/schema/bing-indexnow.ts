import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  jsonb,
  uniqueIndex,
  date,
  real,
  index,
  check,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";
import type {
  IndexNowHostState,
  IndexNowResult,
  IndexNowSkippedUrl,
  IndexNowSource,
} from "../../../shared/utils/indexnow";

// ---------------------------------------------------------------------------
// Bing Webmaster (migration 0102). Bing OAuth connections are per user, one
// Bing site belongs to one project, and every Bing signal is stored per fetch
// day or per Bing period (queries and pages are weekly). Nothing here is
// written to `pages`, `backlink_snapshots` or `domain_metrics`.
// ---------------------------------------------------------------------------

export type BingSyncStatus =
  "queued" | "running" | "ok" | "partial" | "failed" | "auth_expired";

export type BingSyncDataset =
  "traffic" | "queries" | "pages" | "crawl" | "issues" | "links";

export type BingSyncTrigger = "connect" | "schedule" | "manual";

export type BingSyncRunStatus = "running" | "ok" | "failed" | "skipped";

export type BingSubmissionSource = "ui" | "mcp";

export type BingSubmissionResult =
  "sent" | "quota_exceeded" | "rejected" | "error";

export type BingSkippedUrl = { url: string; reason: string };

export const bingConnections = pgTable(
  "bing_connections",
  {
    ...idColumns("bing_connections"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountEmail: text("account_email").notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    scopes: text("scopes").array().notNull(),
    /** Access token expiry, written back on every refresh. */
    expiresAt: timestamp("expires_at").notNull(),
    /** First refusal wins; cleared when the user reconnects. */
    reauthRequiredAt: timestamp("reauth_required_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("bing_connections_user_idx").on(table.userId),
  }),
);

export const projectBingSites = pgTable(
  "project_bing_sites",
  {
    ...idColumns("project_bing_sites"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    bingConnectionId: bigint("bing_connection_id", {
      mode: "number",
    }).references(() => bingConnections.id, { onDelete: "set null" }),
    /** Verbatim `Url` from GetUserSites; never normalized. */
    siteUrl: text("site_url").notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncStatus: text("last_sync_status").$type<BingSyncStatus>(),
    /** An error code only, never provider text. */
    lastSyncError: text("last_sync_error"),
    /** Null: unknown. Set from the granted scope or the first submit result. */
    canSubmit: boolean("can_submit"),
    ...timestamps,
  },
  (table) => ({
    projectUnique: uniqueIndex("project_bing_sites_project_unique").on(
      table.projectId,
    ),
    connectionIdx: index("project_bing_sites_connection_idx").on(
      table.bingConnectionId,
    ),
  }),
);

export const bingSyncRuns = pgTable(
  "bing_sync_runs",
  {
    ...idColumns("bing_sync_runs"),
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    dataset: text("dataset").$type<BingSyncDataset>().notNull(),
    trigger: text("trigger").$type<BingSyncTrigger>().notNull(),
    status: text("status").$type<BingSyncRunStatus>().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    rowsWritten: integer("rows_written").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    errorCode: text("error_code"),
    bullJobId: text("bull_job_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    datasetCheck: check(
      "bing_sync_runs_dataset_check",
      sql`${table.dataset} in ('traffic','queries','pages','crawl','issues','links')`,
    ),
    siteStartedIdx: index("bing_sync_runs_site_started_idx").on(
      table.projectBingSiteId,
      table.startedAt.desc(),
    ),
  }),
);

// Hypertables. Every one is upserted on its unique index, which carries the
// partition column as TimescaleDB requires.

export const bingTrafficDaily = pgTable(
  "bing_traffic_daily",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_traffic_daily_unique").on(
      table.projectBingSiteId,
      table.date,
    ),
  }),
);

export const bingQueryWeekly = pgTable(
  "bing_query_weekly",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    /** The date Bing sends for the week; never reinterpreted. */
    periodDate: date("period_date").notNull(),
    query: text("query").notNull(),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    avgClickPosition: real("avg_click_position"),
    avgImpressionPosition: real("avg_impression_position"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_query_weekly_unique").on(
      table.projectBingSiteId,
      table.periodDate,
      table.query,
    ),
    queryIdx: index("bing_query_weekly_query_idx").on(
      table.projectBingSiteId,
      table.query,
      table.periodDate,
    ),
  }),
);

export const bingPageWeekly = pgTable(
  "bing_page_weekly",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    periodDate: date("period_date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: bigint("page_id", { mode: "number" }).references(() => pages.id, {
      onDelete: "set null",
    }),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    avgClickPosition: real("avg_click_position"),
    avgImpressionPosition: real("avg_impression_position"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_page_weekly_unique").on(
      table.projectBingSiteId,
      table.periodDate,
      table.pageUrl,
    ),
    pageIdx: index("bing_page_weekly_page_idx").on(
      table.projectBingSiteId,
      table.pageId,
    ),
  }),
);

export const bingCrawlDaily = pgTable(
  "bing_crawl_daily",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    crawledPages: integer("crawled_pages"),
    crawlErrors: integer("crawl_errors"),
    inIndex: integer("in_index"),
    inLinks: integer("in_links"),
    code2xx: integer("code_2xx"),
    code301: integer("code_301"),
    code302: integer("code_302"),
    code4xx: integer("code_4xx"),
    code5xx: integer("code_5xx"),
    allOtherCodes: integer("all_other_codes"),
    blockedByRobotsTxt: integer("blocked_by_robots_txt"),
    containsMalware: integer("contains_malware"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_crawl_daily_unique").on(
      table.projectBingSiteId,
      table.date,
    ),
  }),
);

export const bingCrawlIssueDaily = pgTable(
  "bing_crawl_issue_daily",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    capturedOn: date("captured_on").notNull(),
    url: text("url").notNull(),
    httpCode: integer("http_code"),
    /** Raw flag integer; the meaning table lives in shared/utils/bing-issues. */
    issuesFlags: integer("issues_flags").notNull().default(0),
    inLinks: integer("in_links"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_crawl_issue_daily_unique").on(
      table.projectBingSiteId,
      table.capturedOn,
      table.url,
    ),
  }),
);

export const bingLinkCountsDaily = pgTable(
  "bing_link_counts_daily",
  {
    projectBingSiteId: bigint("project_bing_site_id", { mode: "number" })
      .notNull()
      .references(() => projectBingSites.id, { onDelete: "cascade" }),
    capturedOn: date("captured_on").notNull(),
    pageUrl: text("page_url").notNull(),
    linkCount: integer("link_count").notNull().default(0),
    pageId: bigint("page_id", { mode: "number" }).references(() => pages.id, {
      onDelete: "set null",
    }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("bing_link_counts_daily_unique").on(
      table.projectBingSiteId,
      table.capturedOn,
      table.pageUrl,
    ),
  }),
);

export const bingUrlSubmissions = pgTable(
  "bing_url_submissions",
  {
    ...idColumns("bing_url_submissions"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    projectBingSiteId: bigint("project_bing_site_id", {
      mode: "number",
    }).references(() => projectBingSites.id, { onDelete: "set null" }),
    source: text("source").$type<BingSubmissionSource>().notNull(),
    urlCount: integer("url_count").notNull(),
    skippedCount: integer("skipped_count").notNull().default(0),
    /** At most 200 entries; `skippedCount` is the full number. */
    skipped: jsonb("skipped").$type<BingSkippedUrl[]>().notNull().default([]),
    quotaBefore: integer("quota_before"),
    quotaAfter: integer("quota_after"),
    result: text("result").$type<BingSubmissionResult>().notNull(),
    errorCode: text("error_code"),
    /** No foreign key, like indexnow_submissions' log intent. */
    requestedBy: text("requested_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    sourceCheck: check(
      "bing_url_submissions_source_check",
      sql`${table.source} in ('ui','mcp')`,
    ),
    resultCheck: check(
      "bing_url_submissions_result_check",
      sql`${table.result} in ('sent','quota_exceeded','rejected','error')`,
    ),
    projectCreatedIdx: index("bing_url_submissions_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
  }),
);

/**
 * A project's IndexNow key. The key is not a secret: the protocol has the site
 * publish it as `<key>.txt`, so it is stored in clear text. One per project,
 * never per instance: a shared key file would prove ownership of a host for
 * every project on it.
 */
export const indexnowKeys = pgTable("indexnow_keys", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  key: text("key").notNull().unique("indexnow_keys_key_unique"),
  /** The bare and the `www` host with the state of their key file. */
  hosts: jsonb("hosts").$type<IndexNowHostState[]>().notNull().default([]),
  autoSubmit: boolean("auto_submit").notNull().default(false),
  // 1 to 10,000 (CHECK in the migration).
  autoDailyCap: integer("auto_daily_cap").notNull().default(500),
  /**
   * Automatic submit was switched on before any sitemap crawl existed. The
   * first crawl after that only records what is there as the baseline.
   */
  baselinePending: boolean("baseline_pending").notNull().default(false),
  createdBy: text("created_by").references(() => user.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** One row per request sent to a search engine, failed ones included. */
export const indexnowSubmissions = pgTable(
  "indexnow_submissions",
  {
    ...idColumns("indexnow_submissions"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    host: text("host").notNull(),
    source: text("source").$type<IndexNowSource>().notNull(),
    urlCount: integer("url_count").notNull(),
    skippedCount: integer("skipped_count").notNull().default(0),
    /** At most 200 entries; `skippedCount` is the full number. */
    skipped: jsonb("skipped")
      .$type<IndexNowSkippedUrl[]>()
      .notNull()
      .default([]),
    /** Changes the daily cap left for tomorrow ("auto" rows only). */
    deferredCount: integer("deferred_count").notNull().default(0),
    /** The cap that was in force when the row was written. */
    dailyCap: integer("daily_cap"),
    endpoint: text("endpoint").notNull(),
    responseStatus: integer("response_status"),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    result: text("result").$type<IndexNowResult>().notNull(),
    /** An `IndexNowErrorCode`, or null for an accepted request. */
    error: text("error"),
    requestedBy: text("requested_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectCreatedIdx: index("indexnow_submissions_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
  }),
);

/**
 * What IndexNow knows about each URL: what was sent last, and what the sitemap
 * says now. It is what makes "each change once" checkable.
 *
 * - new: never sent and not part of the baseline,
 * - changed: the sitemap's `lastmod` is later than the one sent last.
 *
 * `baseline` marks rows seeded when automatic submit was switched on, so the
 * site that already existed is not announced.
 */
export const indexnowUrlState = pgTable(
  "indexnow_url_state",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** The URL's host with its port, lower case; always derived from `url`. */
    host: text("host").generatedAlwaysAs(
      sql`lower(substring("url" from '^https?://([^/?#]+)'))`,
    ),
    lastSubmittedAt: timestamp("last_submitted_at", { withTimezone: true }),
    /** The `lastmod` sent last. */
    lastLastmod: timestamp("last_lastmod", { withTimezone: true }),
    /** The `lastmod` the latest sitemap crawl listed. */
    sitemapLastmod: timestamp("sitemap_lastmod", { withTimezone: true }),
    /** The latest crawl that listed the URL; null for URLs only ever pasted. */
    seenAt: timestamp("seen_at", { withTimezone: true }),
    baseline: boolean("baseline").notNull().default(false),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.projectId, table.url] }),
    pendingIdx: index("indexnow_url_state_project_seen_idx").on(
      table.projectId,
      table.seenAt,
    ),
  }),
);
