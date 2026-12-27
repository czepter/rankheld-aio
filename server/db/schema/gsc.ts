import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigserial,
  jsonb,
  uniqueIndex,
  date,
  real,
  doublePrecision,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { createId } from "@paralleldrive/cuid2";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";

// GSC OAuth connections (per-user)
export const gscConnections = pgTable("gsc_connections", {
  ...idColumns("gsc_connections"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
  googleAccountEmail: text("google_account_email").notNull(),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
  scopes: text("scopes").array().notNull(),
  /**
   * ACCESS token expiry — roughly an hour out at all times, refreshed
   * automatically. Deliberately not surfaced to users: a credential that is
   * always about to expire is not a signal, it is noise. See
   * `reauthRequiredAt` for the one that is.
   */
  expiresAt: timestamp("expires_at").notNull(),
  /**
   * Set when a worker sees Google answer AUTH_ERROR — i.e. the REFRESH token
   * is revoked or invalid and only the user reconnecting can fix it. Cleared
   * when they do. Null means healthy.
   *
   * This exists because that condition was already detected and emailed about,
   * but never persisted, so the app's own UI had no way to say a word about
   * it: the email was the entire interface (spec 1.4).
   */
  reauthRequiredAt: timestamp("reauth_required_at", { withTimezone: true }),
  ...timestamps,
});

// GSC Properties attached to projects
export const projectGscProperties = pgTable(
  "project_gsc_properties",
  {
    ...idColumns("project_gsc_properties"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    gscConnectionId: integer("gsc_connection_id").references(
      () => gscConnections.id,
    ),
    propertyUrl: text("property_url").notNull(),
    propertyType: text("property_type").notNull(),
    backfillMonths: integer("backfill_months").notNull().default(3),
    lastSyncAt: timestamp("last_sync_at"),
    lastSyncStatus: text("last_sync_status"),
    /** The nightly site health job re-inspects pages. False: it does not. */
    urlInspectionRecheck: boolean("url_inspection_recheck")
      .notNull()
      .default(true),
    ...timestamps,
  },
  (table) => ({
    projectUniqueIdx: uniqueIndex("project_gsc_properties_project_unique").on(
      table.projectId,
    ),
    propertyUniqueIdx: uniqueIndex("project_gsc_properties_unique").on(
      table.projectId,
      table.propertyUrl,
    ),
  }),
);

// Durable sync job state (companion to BullMQ)
export const syncJobs = pgTable("sync_jobs", {
  ...idColumns("sync_jobs"),
  projectId: integer("project_id").references(() => projects.id, {
    onDelete: "cascade",
  }),
  projectGscPropertyId: integer("project_gsc_property_id").references(
    () => projectGscProperties.id,
    { onDelete: "cascade" },
  ),
  kind: text("kind").notNull(),
  status: text("status").notNull(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  errorMessage: text("error_message"),
  payload: jsonb("payload"),
  bullJobId: text("bull_job_id"),
  ...timestamps,
});

export const syncEvents = pgTable(
  "sync_events",
  {
    ...idColumns("sync_events"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    projectGscPropertyId: integer("project_gsc_property_id").references(
      () => projectGscProperties.id,
      { onDelete: "set null" },
    ),
    syncJobId: integer("sync_job_id").references(() => syncJobs.id, {
      onDelete: "set null",
    }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    projectIdIdx: index("sync_events_project_id_idx").on(
      table.projectId,
      table.id.desc(),
    ),
  }),
);

// Per-day brand / non-brand rollup of the query levels (RANKH-62). Charts read
// this instead of scanning `gsc_daily_query` for every page view. `country` is
// `all` (filled from gsc_daily_query) or a country code (filled from
// gsc_daily_query_country); `all` is never derived by adding countries.
// `rules_hash` names the brand terms and rules a row was computed with.
export const gscBrandDaily = pgTable(
  "gsc_brand_daily",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    country: text("country").notNull(),
    segment: text("segment", { enum: ["brand", "non_brand"] }).notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    // Sum of position x impressions; divide by impressions for the average.
    positionWeight: doublePrecision("position_weight").notNull(),
    rulesHash: text("rules_hash").notNull(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_brand_daily_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.country,
      table.segment,
    ),
  }),
);

// Which brand rules the rollup of a property was last completely built for.
// A different hash (or an interrupted build) means a full rebuild; otherwise a
// sync only refreshes the dates it synced.
export const gscBrandRollupState = pgTable("gsc_brand_rollup_state", {
  projectGscPropertyId: integer("project_gsc_property_id")
    .primaryKey()
    .references(() => projectGscProperties.id, { onDelete: "cascade" }),
  rulesHash: text("rules_hash").notNull(),
  status: text("status", { enum: ["building", "ready"] }).notNull(),
  /**
   * While `building`: the last day of the last month that is rebuilt for
   * `rules_hash`. A retry resumes after it instead of starting over.
   */
  builtThrough: date("built_through"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// GSC T1 raw hypertables (7 tables, P1 adds 2)

export const gscDaily = pgTable(
  "gsc_daily",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_unique").on(
      table.projectGscPropertyId,
      table.date,
    ),
  }),
);

export const gscDailyQuery = pgTable(
  "gsc_daily_query",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    query: text("query").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_query_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.query,
    ),
    gscDailyQueryTargetDateIdx: index(
      "gsc_daily_query_annotation_timeline_idx",
    ).on(table.projectGscPropertyId, table.query, table.date),
  }),
);

export const gscDailyPage = pgTable(
  "gsc_daily_page",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_page_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.pageUrl,
    ),
    gscDailyPageTargetDateIdx: index(
      "gsc_daily_page_annotation_timeline_idx",
    ).on(table.projectGscPropertyId, table.pageUrl, table.date),
  }),
);

export const gscDailyQueryPage = pgTable(
  "gsc_daily_query_page",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    query: text("query").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_query_page_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.query,
      table.pageUrl,
    ),
  }),
);

export const gscDailyCountry = pgTable(
  "gsc_daily_country",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    country: text("country").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_country_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.country,
    ),
  }),
);

export const gscDailyQueryCountry = pgTable(
  "gsc_daily_query_country",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    query: text("query").notNull(),
    country: text("country").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_query_country_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.query,
      table.country,
    ),
  }),
);

export const gscDailyPageCountry = pgTable(
  "gsc_daily_page_country",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    country: text("country").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_page_country_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.pageUrl,
      table.country,
    ),
  }),
);

export const unassignedKeywordDaily = pgTable(
  "unassigned_keyword_daily",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    country: text("country").notNull().default("all"),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position"),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("unassigned_keyword_daily_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.country,
    ),
    projectDateIdx: index("unassigned_keyword_daily_project_date_idx").on(
      table.projectId,
      table.date.desc(),
    ),
  }),
);

export const unassignedKeywordPageDaily = pgTable(
  "unassigned_keyword_page_daily",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position"),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("unassigned_keyword_page_daily_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.pageUrl,
    ),
    projectDateIdx: index("unassigned_keyword_page_daily_project_date_idx").on(
      table.projectId,
      table.date.desc(),
    ),
    pageDateIdx: index("unassigned_keyword_page_daily_page_date_idx").on(
      table.pageId,
      table.date.desc(),
    ),
  }),
);

// Keyword queries normalized from GSC query rows within a project
export const keywordQueries = pgTable(
  "keyword_queries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("keyword_queries_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    normalizedQuery: text("normalized_query").notNull(),
    firstSeenDate: date("first_seen_date"),
    lastSeenDate: date("last_seen_date"),
    targetPageId: integer("target_page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    targetPageUrl: text("target_page_url"),
    ...timestamps,
  },
  (table) => ({
    projectNormalizedUnique: uniqueIndex(
      "keyword_queries_project_normalized_unique",
    ).on(table.projectId, table.normalizedQuery),
    projectLastSeenIdx: index("keyword_queries_project_last_seen_idx").on(
      table.projectId,
      table.lastSeenDate.desc(),
    ),
    targetPageIdx: index("keyword_queries_target_page_idx").on(
      table.targetPageId,
    ),
  }),
);

// User-defined keyword groups (topic clusters over search queries)
export const keywordGroups = pgTable(
  "keyword_groups",
  {
    ...idColumns("keyword_groups"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex("keyword_groups_project_name_unique").on(
      table.projectId,
      table.name,
    ),
    projectIdx: index("keyword_groups_project_idx").on(table.projectId),
  }),
);

// Match rules defining a group's membership. `mode` is a TEXT union enforced in
// code (see shared/utils/keyword-group-match.ts); `exact` doubles as a manual link.
export const keywordGroupRules = pgTable(
  "keyword_group_rules",
  {
    ...idColumns("keyword_group_rules"),
    groupId: integer("group_id")
      .notNull()
      .references(() => keywordGroups.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    groupModeTermUnique: uniqueIndex(
      "keyword_group_rules_group_mode_term_unique",
    ).on(table.groupId, table.mode, table.normalizedTerm),
    groupIdx: index("keyword_group_rules_group_idx").on(table.groupId),
  }),
);

/**
 * The sitemaps Search Console lists for a property, one row per sitemap per
 * run (append-only). Counts are Google's own, not ours.
 */
export const gscSitemapEvents = pgTable(
  "gsc_sitemap_events",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    gscPropertyId: integer("gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSubmitted: timestamp("last_submitted", { withTimezone: true }),
    lastDownloaded: timestamp("last_downloaded", { withTimezone: true }),
    isPending: boolean("is_pending"),
    isSitemapsIndex: boolean("is_sitemaps_index"),
    errors: integer("errors").notNull().default(0),
    warnings: integer("warnings").notNull().default(0),
    submittedUrls: integer("submitted_urls"),
  },
  (table) => ({
    propertyPathIdx: index("gsc_sitemap_events_property_path_captured_idx").on(
      table.gscPropertyId,
      table.path,
      table.capturedAt.desc(),
    ),
    projectCapturedIdx: index("gsc_sitemap_events_project_captured_idx").on(
      table.projectId,
      table.capturedAt.desc(),
    ),
  }),
);

export type SearchOpportunityTopQuery = {
  query: string;
  impressions: number;
  clicks: number;
  position: number;
};

// Page-level search opportunities (RANKH-66): one row per candidate page,
// replaced per project in one transaction by the nightly job. A plain table,
// not a hypertable: it holds the latest run only, no history.
export const searchOpportunities = pgTable(
  "search_opportunities",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Keyed by URL: a candidate page may have no `pages` row. */
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    windowStart: date("window_start").notNull(),
    windowEnd: date("window_end").notNull(),
    demandImpressions: integer("demand_impressions").notNull(),
    candidateQueries: integer("candidate_queries").notNull(),
    avgPosition: real("avg_position").notNull(),
    /** `key_events` | `engagement_rate`. One basis per project and run. */
    valueBasis: text("value_basis").notNull(),
    /** Null: no matched landing-page row (or too few sessions for the rate). */
    valueRaw: real("value_raw"),
    demandPct: real("demand_pct").notNull(),
    /** Null while `value_raw` is null; the value part then counts as 0. */
    valuePct: real("value_pct"),
    /** `no_landing_page` | `too_few_sessions`; null while `value_raw` is set. */
    valueMissingReason: text("value_missing_reason"),
    reachPct: real("reach_pct").notNull(),
    score: integer("score").notNull(),
    topQueries: jsonb("top_queries")
      .$type<SearchOpportunityTopQuery[]>()
      .notNull(),
    /**
     * How much analytics data the window holds, so a sparse window can be
     * labelled: first and last day with a landing-page row, and how many
     * days of the window have one. Null dates and 0 days: none.
     */
    gaFirstDay: date("ga_first_day"),
    gaLastDay: date("ga_last_day"),
    gaDaysWithData: integer("ga_days_with_data").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.projectId, table.pageUrl] }),
    // Matches the read order (score, demand, URL) so a page of the list is an
    // index scan; every column is NOT NULL, NULLS LAST is only spelled out so
    // the query and the index agree.
    scoreIdx: index("search_opportunities_project_score_idx").on(
      table.projectId,
      table.score.desc(),
      table.demandImpressions.desc(),
      table.pageUrl,
    ),
  }),
);
