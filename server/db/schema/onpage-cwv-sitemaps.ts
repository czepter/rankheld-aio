import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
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
import { createId } from "@paralleldrive/cuid2";
import { idColumns, timestamps } from "./_helpers";
import { projects } from "./projects-teams";
import type {
  LighthouseDevice,
  LighthouseFailedAudit,
} from "../../../shared/types/lighthouse";
import type { RichResultIssue } from "../../../shared/types/inspection";

// Pages table (discovered URLs within a project)
export const pages = pgTable(
  "pages",
  {
    ...idColumns("pages"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title"),
    firstSeenDate: date("first_seen_date"),
    lastSeenDate: date("last_seen_date"),
    renderingMode: text("rendering_mode"),
    statusCode: integer("status_code"),
    canonicalUrl: text("canonical_url"),
    metaRobots: text("meta_robots"),
    robotsBlocked: boolean("robots_blocked"),
    lastStatusCheckAt: timestamp("last_status_check_at"),
    /** `statusCode` is the first response; this is the last one of the chain. */
    finalStatusCode: integer("final_status_code"),
    finalUrl: text("final_url"),
    redirectCount: smallint("redirect_count"),
    xRobotsTag: text("x_robots_tag"),
    /** When title, canonical and robots signals were last really read. */
    signalsCheckedAt: timestamp("signals_checked_at"),
    metaDescription: text("meta_description"),
    h1Count: smallint("h1_count"),
    h1Texts: jsonb("h1_texts").$type<string[]>(),
    headingSequence: text("heading_sequence"),
    wordCount: integer("word_count"),
    contentHash: text("content_hash"),
    imageCount: integer("image_count"),
    imagesMissingAlt: integer("images_missing_alt"),
    canonicalHeader: text("canonical_header"),
    internalLinkCount: integer("internal_link_count"),
    externalLinkCount: integer("external_link_count"),
    htmlTruncated: boolean("html_truncated"),
    /** Of the last check that got a response, read or not. */
    responseTimeMs: integer("response_time_ms"),
    contentType: text("content_type"),
    contentBytes: integer("content_bytes"),
    ...timestamps,
  },
  (table) => ({
    unique: uniqueIndex("pages_unique").on(table.projectId, table.url),
    projectStatusCheckIdx: index("pages_project_status_check_idx").on(
      table.projectId,
      table.lastStatusCheckAt,
    ),
    projectRenderingIdx: index("pages_project_rendering_idx").on(
      table.projectId,
      table.renderingMode,
    ),
  }),
);

/**
 * The one main keyword (and optional place) a page is meant to be found for.
 * Only what the owner confirmed is stored here; suggestions are computed on
 * read (RANKH-84).
 */
export const pageTargets = pgTable(
  "page_targets",
  {
    ...idColumns("page_targets"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    /** Free text in the language of the page, e.g. a town. */
    place: text("place"),
    ...timestamps,
  },
  (table) => ({
    pageUnique: uniqueIndex("page_targets_page_unique").on(table.pageId),
    projectIdx: index("page_targets_project_idx").on(table.projectId),
  }),
);

// User-defined page groups (clusters over canonical project pages)
export const pageGroups = pgTable(
  "page_groups",
  {
    ...idColumns("page_groups"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex("page_groups_project_name_unique").on(
      table.projectId,
      table.name,
    ),
    projectIdx: index("page_groups_project_idx").on(table.projectId),
  }),
);

// Match rules defining a page group's canonical page membership.
export const pageGroupRules = pgTable(
  "page_group_rules",
  {
    ...idColumns("page_group_rules"),
    groupId: integer("group_id")
      .notNull()
      .references(() => pageGroups.id, { onDelete: "cascade" }),
    field: text("field").notNull(),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    groupFieldModeTermUnique: uniqueIndex(
      "page_group_rules_group_field_mode_term_unique",
    ).on(table.groupId, table.field, table.mode, table.normalizedTerm),
    groupIdx: index("page_group_rules_group_idx").on(table.groupId),
  }),
);

// Page state events hypertable (append-only time-series)
export const pageStateEvents = pgTable("page_state_events", {
  pageId: integer("page_id")
    .notNull()
    .references(() => pages.id, { onDelete: "cascade" }),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  capturedAt: timestamp("captured_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  statusCode: integer("status_code"),
  redirectChain: jsonb("redirect_chain"),
  finalUrl: text("final_url"),
  canonicalUrl: text("canonical_url"),
  metaRobots: text("meta_robots"),
  robotsBlocked: boolean("robots_blocked"),
  errorMessage: text("error_message"),
  finalStatusCode: integer("final_status_code"),
  redirectCount: smallint("redirect_count"),
  xRobotsTag: text("x_robots_tag"),
  responseTimeMs: integer("response_time_ms"),
  wordCount: integer("word_count"),
  /** Null when the check read no signals: unknown, not an empty title. */
  title: text("title"),
  /* Like `title`: null when the check read no signals, so null is "unknown". */
  metaDescription: text("meta_description"),
  h1Texts: jsonb("h1_texts").$type<string[]>(),
  imagesMissingAlt: integer("images_missing_alt"),
  /*
   * Read from the main content, apart from the frame the whole site shares.
   * Only rows with the same `extractionVersion` are comparable; a null version
   * is a row from before the main content was read, or an unread check.
   */
  contentHash: text("content_hash"),
  mainWordCount: integer("main_word_count"),
  contentInternalLinkCount: integer("content_internal_link_count"),
  frameHash: text("frame_hash"),
  frameInternalLinkCount: integer("frame_internal_link_count"),
  extractionVersion: smallint("extraction_version"),
  /*
   * The rest of what a check reads and stores on `pages`, kept per check so
   * every signal has a history. Null: not read. `canonicalHeader` is "" when
   * the page was read and sent none. The parity test in
   * server/db/__tests__ fails when `pages` gains a signal that is not here.
   */
  headingSequence: text("heading_sequence"),
  h1Count: smallint("h1_count"),
  imageCount: integer("image_count"),
  canonicalHeader: text("canonical_header"),
  internalLinkCount: integer("internal_link_count"),
  externalLinkCount: integer("external_link_count"),
  htmlTruncated: boolean("html_truncated"),
  contentType: text("content_type"),
  contentBytes: integer("content_bytes"),
});

/**
 * The rendering mode a project was detected to have, appended only when it
 * changes. The mode is a project setting that the rendering-detect job writes,
 * not something a page check reads (`pages.rendering_mode` has no writer), so
 * its history is per project and not a column of `page_state_events`. A few
 * rows per project in its lifetime: a plain table, not a hypertable.
 */
export const projectRenderingEvents = pgTable(
  "project_rendering_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    renderingMode: text("rendering_mode").notNull(),
    /** What the project had before; "auto" or null for the first detection. */
    previousMode: text("previous_mode"),
  },
  (table) => ({
    projectCapturedIdx: index(
      "project_rendering_events_project_captured_idx",
    ).on(table.projectId, table.capturedAt.desc()),
  }),
);

// CWV (Core Web Vitals) runs hypertable (append-only time-series)
export const cwvRuns = pgTable(
  "cwv_runs",
  {
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId()),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    device: text("device").notNull().default("mobile"),
    lcp: real("lcp"),
    fid: real("fid"),
    inp: real("inp"),
    cls: real("cls"),
    fcp: real("fcp"),
    /** Milliseconds, `server-response-time`. */
    ttfb: real("ttfb"),
    /** Milliseconds, `speed-index`. */
    speedIndex: real("speed_index"),
    /** Milliseconds, `total-blocking-time`: the lab metric for responsiveness. */
    tbt: real("tbt"),
    /** Milliseconds, `interactive`; null when Lighthouse no longer reports it. */
    tti: real("tti"),
    performanceScore: integer("performance_score"),
    accessibilityScore: integer("accessibility_score"),
    bestPracticesScore: integer("best_practices_score"),
    seoScore: integer("seo_score"),
    lighthouseVersion: text("lighthouse_version"),
    runDurationMs: integer("run_duration_ms"),
    errorMessage: text("error_message"),
    rawJsonUrl: text("raw_json_url"),
  },
  (table) => ({
    projectPageCapturedIdx: index("cwv_runs_project_page_captured_idx").on(
      table.projectId,
      table.pageId,
      table.capturedAt.desc(),
    ),
  }),
);

/**
 * The failed audits of the latest successful run of a page and device. One
 * row per pair, replaced by the next run: the audits are what a developer
 * reads, the history of them is not.
 */
export const cwvRunDetails = pgTable(
  "cwv_run_details",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    device: text("device").$type<LighthouseDevice>().notNull(),
    /** The `cwv_runs` row these audits belong to. */
    runCuid: text("run_cuid").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    failedAudits: jsonb("failed_audits")
      .$type<LighthouseFailedAudit[]>()
      .notNull()
      .default([]),
  },
  (table) => ({
    pk: primaryKey({
      name: "cwv_run_details_pk",
      columns: [table.pageId, table.device],
    }),
    projectIdx: index("cwv_run_details_project_idx").on(table.projectId),
  }),
);

// T2 Snapshots: bitemporal rollups for dashboards (4 tables for Phase 4.1-4.3)

// project_snapshots: daily rollup of GSC + CWV metrics
/**
 * Daily OnPage rollup — one row per project per day, written by the
 * `onpage-rollup` cron.
 *
 * Plain table on purpose (see migration 0037): at one row per project per day
 * the volume never justifies a hypertable, and extra chunks are precisely what
 * the read path has to avoid here.
 *
 * CWV is stored as `cwv_good` / `cwv_total` rather than a percentage so the
 * denominator survives — a "100 % good" built from two measured pages is a
 * different fact from one built from twelve hundred.
 */
export const onpageDaily = pgTable(
  "onpage_daily",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    pagesLive: integer("pages_live").notNull().default(0),
    pagesPending: integer("pages_pending").notNull().default(0),
    pagesUnreachable: integer("pages_unreachable").notNull().default(0),
    http2xx: integer("http_2xx").notNull().default(0),
    http3xx: integer("http_3xx").notNull().default(0),
    http4xx: integer("http_4xx").notNull().default(0),
    http5xx: integer("http_5xx").notNull().default(0),
    httpUnknown: integer("http_unknown").notNull().default(0),
    cwvGood: integer("cwv_good").notNull().default(0),
    cwvTotal: integer("cwv_total").notNull().default(0),
    sitemapCovered: integer("sitemap_covered").notNull().default(0),
    sitemapMissing: integer("sitemap_missing").notNull().default(0),
    sitemapOrphaned: integer("sitemap_orphaned").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({
      name: "onpage_daily_project_date_pk",
      columns: [table.projectId, table.validForDate],
    }),
    projectDateIdx: index("onpage_daily_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
  }),
);

// Sitemap event hypertables (append-only time-series)

export const sitemapFetchEvents = pgTable(
  "sitemap_fetch_events",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sitemapId: text("sitemap_id").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    fetchStatus: text("fetch_status").notNull(),
    urlCount: integer("url_count"),
    newUrls: integer("new_urls"),
    removedUrls: integer("removed_urls"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    projectSitemapIdx: index("sitemap_fetch_events_project_sitemap_idx").on(
      table.projectId,
      table.sitemapId,
      table.capturedAt.desc(),
    ),
  }),
);

export const sitemapUrlMembershipEvents = pgTable(
  "sitemap_url_membership_events",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sitemapId: text("sitemap_id").notNull(),
    pageUrl: text("page_url").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    event: text("event").notNull(),
  },
  (table) => ({
    projectSitemapIdx: index("sitemap_url_membership_project_sitemap_idx").on(
      table.projectId,
      table.sitemapId,
      table.capturedAt.desc(),
    ),
    projectUrlIdx: index("sitemap_url_membership_project_url_idx").on(
      table.projectId,
      table.pageUrl,
      table.capturedAt.desc(),
    ),
  }),
);

/**
 * What Google's URL Inspection API said about a page, one row per check
 * (append-only). A row with `errorMessage` is a failed call and carries no
 * reading. `richResultIssues` is `[]` when Google found none and null when
 * the response had no rich-results section.
 */
export const pageInspectionEvents = pgTable(
  "page_inspection_events",
  {
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    verdict: text("verdict"),
    coverageState: text("coverage_state"),
    indexingState: text("indexing_state"),
    robotsTxtState: text("robots_txt_state"),
    pageFetchState: text("page_fetch_state"),
    googleCanonical: text("google_canonical"),
    userCanonical: text("user_canonical"),
    lastCrawlTime: timestamp("last_crawl_time", { withTimezone: true }),
    crawledAs: text("crawled_as"),
    richResultsVerdict: text("rich_results_verdict"),
    richResultIssues: jsonb("rich_result_issues").$type<RichResultIssue[]>(),
    errorMessage: text("error_message"),
    /** `schedule` (nightly job), `user` (UI) or `mcp` (agent). */
    source: text("source").notNull().default("schedule"),
    /** The user who asked, for `user` and `mcp`; no FK (hypertable). */
    requestedBy: text("requested_by"),
    /** Sitemaps Google found the page in (`indexStatusResult.sitemap`). */
    referringSitemaps: jsonb("referring_sitemaps").$type<string[]>(),
    /** Pages Google found a link to this page on. */
    referringUrls: jsonb("referring_urls").$type<string[]>(),
    /** Google's mobile usability block; null when it returned none. */
    mobileUsability: jsonb("mobile_usability").$type<Record<
      string,
      unknown
    > | null>(),
    /** Link to the page in Search Console. */
    inspectionLink: text("inspection_link"),
    /**
     * Names of the fields that differ from the previous successful reading of
     * the page; empty on the first one. See `INSPECTION_DIFF_FIELDS`.
     */
    changedFields: text("changed_fields")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Google's `inspectionResult` as received. */
    raw: jsonb("raw").$type<Record<string, unknown> | null>(),
  },
  (table) => ({
    pageCapturedIdx: index("page_inspection_events_page_captured_idx").on(
      table.pageId,
      table.capturedAt.desc(),
    ),
    projectCapturedIdx: index("page_inspection_events_project_captured_idx").on(
      table.projectId,
      table.capturedAt.desc(),
    ),
  }),
);

/**
 * What the user decided about a sitemap. Sitemaps are found by the crawler, so
 * a row exists only where the user changed something: added one by hand
 * (`origin = 'manual'`), ignored one, or removed one. No row means "found and
 * read as usual".
 *
 * `ignored` stays in the list but is not crawled and does not count towards
 * sitemap coverage. `removed` is gone from the list and not crawled either.
 */
export const projectSitemaps = pgTable(
  "project_sitemaps",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    origin: text("origin").notNull().default("detected"),
    state: text("state").notNull().default("active"),
    ...timestamps,
  },
  (table) => ({
    projectUrlUnique: uniqueIndex("project_sitemaps_project_url_unique").on(
      table.projectId,
      table.url,
    ),
  }),
);
