import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  bigserial,
  smallint,
  jsonb,
  uniqueIndex,
  date,
  real,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns, timestamps, bytea } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";
import type {
  AuditBlockReason,
  AuditCrawlResult,
  AuditOptions,
  AuditPageSource,
  AuditRunStatus,
  AuditScheduleFrequency,
  AuditSeverity,
  AuditStopReason,
  AuditSummary,
  AuditTrigger,
} from "../../../shared/types/audit";
import type {
  AuditLighthouseReason,
  AuditLighthouseStatus,
  LighthouseDevice,
  LighthouseFailedAudit,
} from "../../../shared/types/lighthouse";
import type { RecommendationRuleUrl } from "../../../shared/types/recommendations";
import type { StructuredDataSummary } from "../../../shared/types/structured-data";

/**
 * Site audit (crawl on demand). Plain tables: access is by run, not by time,
 * and a run is deleted as a whole.
 */
export const auditRuns = pgTable(
  "audit_runs",
  {
    ...idColumns("audit_runs"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<AuditRunStatus>().notNull().default("queued"),
    stopReason: text("stop_reason").$type<AuditStopReason>(),
    trigger: text("trigger").$type<AuditTrigger>().notNull(),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    options: jsonb("options").$type<AuditOptions>().notNull(),
    startUrl: text("start_url").notNull(),
    /** Empty until the start URL was resolved. */
    scopeHosts: jsonb("scope_hosts").$type<string[]>().notNull().default([]),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
    heartbeatAt: timestamp("heartbeat_at"),
    cancelRequestedAt: timestamp("cancel_requested_at"),
    /** Which delivery of the job owns the run; an older one stops. */
    workerToken: text("worker_token"),
    resumeCount: integer("resume_count").notNull().default(0),
    pagesCrawled: integer("pages_crawled").notNull().default(0),
    pagesFailed: integer("pages_failed").notNull().default(0),
    urlsSkippedRobots: integer("urls_skipped_robots").notNull().default(0),
    urlsSkippedExcluded: integer("urls_skipped_excluded").notNull().default(0),
    urlsDropped: integer("urls_dropped").notNull().default(0),
    frontierRemaining: integer("frontier_remaining").notNull().default(0),
    renderedPages: integer("rendered_pages").notNull().default(0),
    waitedMs: integer("waited_ms").notNull().default(0),
    isComplete: boolean("is_complete").notNull().default(false),
    blockReason: text("block_reason").$type<AuditBlockReason>(),
    errorMessage: text("error_message"),
    summary: jsonb("summary").$type<AuditSummary>(),
    /** The page checks this run judged; null where no states were recorded. */
    judgedChecks: jsonb("judged_checks").$type<string[]>(),
    /** Pages and links were removed; the run and its summary stay. */
    prunedAt: timestamp("pruned_at"),
    ...timestamps,
  },
  (table) => ({
    activePerProject: uniqueIndex("audit_runs_one_active_per_project")
      .on(table.projectId)
      .where(sql`${table.status} in ('queued', 'running')`),
    projectIdx: index("audit_runs_project_idx").on(table.projectId, table.id),
  }),
);

/**
 * The traffic light of each page a run reached, kept when the run's pages and
 * findings are pruned (RANKH-91). Only what is not green is listed: a check in
 * the run's `judgedChecks` that is named nowhere was green.
 */
export const auditPageStates = pgTable(
  "audit_page_states",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    red: jsonb("red").$type<string[]>().notNull(),
    yellow: jsonb("yellow").$type<string[]>().notNull(),
    unchecked: jsonb("unchecked").$type<string[]>().notNull(),
  },
  (table) => ({
    runUrlUnique: uniqueIndex("audit_page_states_run_url_unique").on(
      table.runId,
      table.url,
    ),
    projectUrlIdx: index("audit_page_states_project_url_idx").on(
      table.projectId,
      table.url,
    ),
  }),
);

export const auditPages = pgTable(
  "audit_pages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    source: text("source").$type<AuditPageSource>().notNull(),
    crawlResult: text("crawl_result").$type<AuditCrawlResult>().notNull(),
    statusCode: integer("status_code"),
    redirectTo: text("redirect_to"),
    errorCode: text("error_code"),
    responseTimeMs: integer("response_time_ms"),
    contentType: text("content_type"),
    contentBytes: integer("content_bytes"),
    // What was read from the document, named as on `pages`.
    title: text("title"),
    canonicalUrl: text("canonical_url"),
    metaRobots: text("meta_robots"),
    xRobotsTag: text("x_robots_tag"),
    metaDescription: text("meta_description"),
    h1Count: smallint("h1_count"),
    h1Texts: jsonb("h1_texts").$type<string[]>(),
    headingSequence: text("heading_sequence"),
    headingOutline:
      jsonb("heading_outline").$type<{ level: number; text: string }[]>(),
    /** How often the text says the page's main keyword. */
    keywordHits: integer("keyword_hits"),
    wordCount: integer("word_count"),
    contentHash: text("content_hash"),
    imageCount: integer("image_count"),
    imagesMissingAlt: integer("images_missing_alt"),
    canonicalHeader: text("canonical_header"),
    internalLinkCount: integer("internal_link_count"),
    externalLinkCount: integer("external_link_count"),
    htmlTruncated: boolean("html_truncated"),
    rendered: boolean("rendered").notNull().default(false),
    inSitemap: boolean("in_sitemap").notNull().default(false),
    /** What kept the crawler out, when `crawlResult` is `blocked`. */
    blockReason: text("block_reason").$type<"forbidden" | "challenge">(),
    // Read for the checks; `pages` does not hold them.
    noindex: boolean("noindex"),
    hasAppRoot: boolean("has_app_root"),
    scriptCount: smallint("script_count"),
    /** JSON-LD as the audit judged it; null when the page has none. */
    structuredData: jsonb("structured_data").$type<StructuredDataSummary>(),
    /** Shortest link path from the start page; null when links do not lead there. */
    clickDepth: integer("click_depth"),
    inboundInternalLinks: integer("inbound_internal_links")
      .notNull()
      .default(0),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    runUrl: uniqueIndex("audit_pages_run_url_unique").on(
      table.runId,
      table.url,
    ),
    runIdIdx: index("audit_pages_run_id_idx").on(table.runId, table.id),
    runDepthIdx: index("audit_pages_run_depth_idx").on(
      table.runId,
      table.clickDepth,
    ),
    // Deleting a page would otherwise scan every audit page.
    pageIdx: index("audit_pages_page_idx").on(table.pageId),
  }),
);

/** Internal links only, one row per pair of source page and target URL. */
export const auditLinks = pgTable(
  "audit_links",
  {
    runId: bigint("run_id", { mode: "number" }).notNull(),
    fromPageId: bigint("from_page_id", { mode: "number" })
      .notNull()
      .references(() => auditPages.id, { onDelete: "cascade" }),
    toUrl: text("to_url").notNull(),
    // No foreign key: it would cost a lookup per deleted page.
    toPageId: bigint("to_page_id", { mode: "number" }),
    anchor: text("anchor").notNull().default(""),
    rel: text("rel").notNull().default(""),
  },
  (table) => ({
    fromIdx: index("audit_links_from_idx").on(table.fromPageId),
    runTargetIdx: index("audit_links_run_target_idx").on(
      table.runId,
      table.toPageId,
    ),
  }),
);

/**
 * Every in-scope URL a run has seen, so that the queue and the visited set
 * survive a restart. Emptied when the run ends.
 */
export const auditFrontier = pgTable(
  "audit_frontier",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    state: text("state")
      .$type<"pending" | "in_flight" | "done" | "robots" | "excluded">()
      .notNull()
      .default("pending"),
    /** 0 start, 1 sitemap, 2 link. */
    priority: smallint("priority").notNull(),
    depth: integer("depth").notNull().default(0),
    source: text("source").$type<AuditPageSource>().notNull(),
    inSitemap: boolean("in_sitemap").notNull().default(false),
  },
  (table) => ({
    runUrl: uniqueIndex("audit_frontier_run_url_unique").on(
      table.runId,
      table.url,
    ),
    nextIdx: index("audit_frontier_next_idx").on(
      table.runId,
      table.state,
      table.priority,
      table.depth,
      table.id,
    ),
  }),
);

/** What the checks found in one run. Removed together with the run's pages. */
export const auditFindings = pgTable(
  "audit_findings",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    checkId: text("check_id").notNull(),
    /** As judged then; a later change of the registry leaves it. */
    severity: text("severity").$type<AuditSeverity>().notNull(),
    // No foreign key, like `audit_links.to_page_id`. Null for the whole run.
    auditPageId: bigint("audit_page_id", { mode: "number" }),
    url: text("url").notNull(),
    value: jsonb("value").$type<Record<string, unknown>>().notNull(),
    groupKey: text("group_key"),
    /** Against the previous completed run; null when there was none. */
    isNew: boolean("is_new"),
  },
  (table) => ({
    runCheckUrl: uniqueIndex("audit_findings_run_check_url_unique").on(
      table.runId,
      table.checkId,
      table.url,
    ),
    runPageIdx: index("audit_findings_run_page_idx").on(
      table.runId,
      table.auditPageId,
    ),
  }),
);

/**
 * Lighthouse measurements of an audit run: at most 10 pages, each for mobile
 * and desktop. Rows are written when the pages are chosen (`pending`) and
 * filled by the `audit-lighthouse` queue. Separate from `cwv_runs` because an
 * audited URL need not be a known page. Removed together with the run's pages.
 */
export const auditLighthouseRuns = pgTable(
  "audit_lighthouse_runs",
  {
    ...idColumns("audit_lighthouse_runs"),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    // No foreign key, like `audit_findings.audit_page_id`.
    auditPageId: bigint("audit_page_id", { mode: "number" }).notNull(),
    /** Kept here: the pages of an old run are removed. */
    url: text("url").notNull(),
    device: text("device").$type<LighthouseDevice>().notNull(),
    reason: text("reason").$type<AuditLighthouseReason>().notNull(),
    /** `/blog/*` when the page stands for a URL pattern. */
    pattern: text("pattern"),
    status: text("status")
      .$type<AuditLighthouseStatus>()
      .notNull()
      .default("pending"),
    lcp: real("lcp"),
    fid: real("fid"),
    inp: real("inp"),
    cls: real("cls"),
    fcp: real("fcp"),
    ttfb: real("ttfb"),
    speedIndex: real("speed_index"),
    tbt: real("tbt"),
    tti: real("tti"),
    performanceScore: integer("performance_score"),
    accessibilityScore: integer("accessibility_score"),
    bestPracticesScore: integer("best_practices_score"),
    seoScore: integer("seo_score"),
    failedAudits: jsonb("failed_audits").$type<LighthouseFailedAudit[]>(),
    /** gzip of the Lighthouse result without its screenshots. */
    payloadGz: bytea("payload_gz"),
    lighthouseVersion: text("lighthouse_version"),
    runDurationMs: integer("run_duration_ms"),
    errorMessage: text("error_message"),
    measuredAt: timestamp("measured_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    runPageDevice: uniqueIndex(
      "audit_lighthouse_runs_run_page_device_unique",
    ).on(table.runId, table.auditPageId, table.device),
  }),
);

export const auditSchedules = pgTable("audit_schedules", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  frequency: text("frequency").$type<AuditScheduleFrequency>().notNull(),
  options: jsonb("options").$type<AuditOptions>().notNull(),
  nextRunAt: timestamp("next_run_at").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  /** Mail the owner when a scheduled run finds new critical problems. */
  notifyOnNewCritical: boolean("notify_on_new_critical")
    .notNull()
    .default(true),
  /** Mail the owner when a scheduled run makes any check of a page worse. */
  notifyOnWorsening: boolean("notify_on_worsening").notNull().default(false),
  /** Why the last due run did not start. */
  lastSkipReason: text("last_skip_reason"),
  lastSkippedAt: timestamp("last_skipped_at"),
  ...timestamps,
});

/**
 * "Maßnahmen" (RANKH-13). Written only by the `recommendations` job, read by
 * the route, the MCP tool and the weekly mail. Nothing here is a user
 * decision: a card or step exists because data carries it.
 */

/** One row per project: when the job last ran and over which window. */
export const recommendationRuns = pgTable("recommendation_runs", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
  windowStart: date("window_start"),
  windowEnd: date("window_end"),
});

/** "Beheben" and "Aufräumen" rows. Replaced per project on every run. */
export const recommendationRules = pgTable(
  "recommendation_rules",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    ruleKey: text("rule_key").notNull(),
    section: text("section").notNull(),
    source: text("source").notNull(),
    count: integer("count").notNull(),
    clicksAtStake: integer("clicks_at_stake"),
    params: jsonb("params")
      .$type<Record<string, string | number>>()
      .notNull()
      .default({}),
    path: text("path").notNull(),
    /** The URLs `count` counts; null for rules that count no pages. */
    urls: jsonb("urls").$type<RecommendationRuleUrl[]>(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.projectId, table.ruleKey] }),
  }),
);

/** One card per page. Open cards are unique per page; done cards are history. */
export const recommendationCards = pgTable(
  "recommendation_cards",
  {
    ...idColumns("recommendation_cards"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    /** The pages cuid, kept here so the read path needs no join. */
    pageCuid: text("page_cuid"),
    state: text("state").$type<"open" | "done">().notNull().default("open"),
    windowStart: date("window_start").notNull(),
    windowEnd: date("window_end").notNull(),
    possibleClicks: integer("possible_clicks").notNull().default(0),
    basis: text("basis").$type<"reach" | "snippet">().notNull(),
    signals: jsonb("signals").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    doneAt: date("done_at"),
    effect: jsonb("effect"),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    openPerPage: uniqueIndex("recommendation_cards_open_page_unique")
      .on(table.projectId, table.pageUrl)
      .where(sql`${table.state} = 'open'`),
    projectStateIdx: index("recommendation_cards_project_state_idx").on(
      table.projectId,
      table.state,
      table.possibleClicks.desc(),
    ),
  }),
);

/** A step of a card; ticks itself when newer data shows it done. */
export const recommendationSteps = pgTable(
  "recommendation_steps",
  {
    cardId: bigint("card_id", { mode: "number" })
      .notNull()
      .references(() => recommendationCards.id, { onDelete: "cascade" }),
    stepKey: text("step_key").notNull(),
    source: text("source").notNull(),
    status: text("status").$type<"open" | "done">().notNull().default("open"),
    params: jsonb("params")
      .$type<Record<string, string | number>>()
      .notNull()
      .default({}),
    suggestions: jsonb("suggestions").$type<string[]>().notNull().default([]),
    nextCheck: jsonb("next_check"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    doneAt: date("done_at"),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.cardId, table.stepKey] }),
  }),
);
