import {
  pgTable,
  text,
  boolean,
  timestamp,
  varchar,
  integer,
  bigint,
  bigserial,
  foreignKey,
  smallint,
  jsonb,
  uniqueIndex,
  date,
  real,
  doublePrecision,
  index,
  check,
  primaryKey,
  serial,
  numeric,
  type AnyPgColumn,
  unique,
  customType,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { idColumns, timestamps } from "./helpers";
import type {
  ShareLocale,
  SharePeriodDays,
  ShareView,
  ShareArea,
} from "../../shared/types/share";
import type {
  AnalyticsProviderId,
  AnalyticsTokenProviderId,
} from "../../shared/utils/analytics-sources";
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
} from "../../shared/types/audit";
import type {
  AuditLighthouseReason,
  AuditLighthouseStatus,
  LighthouseDevice,
  LighthouseFailedAudit,
} from "../../shared/types/lighthouse";
import type { RichResultIssue } from "../../shared/types/inspection";
import type { RecommendationRuleUrl } from "../../shared/types/recommendations";
import type { WatchedLink } from "../../shared/types/domain-metrics";
import type { StructuredDataSummary } from "../../shared/types/structured-data";
import type {
  ComparisonLighthouse,
  ComparisonPageReason,
  ComparisonPageRole,
  ComparisonPageStatus,
  ComparisonSerpContext,
  ComparisonSerpPage,
  PageComparisonScore,
  PageComparisonSignals,
  PageComparisonStatus,
} from "../../shared/types/page-comparison";
import type { SerpKeywordDevice } from "../../shared/utils/serp-keyword-normalize";
import type {
  IndexNowHostState,
  IndexNowResult,
  IndexNowSkippedUrl,
  IndexNowSource,
} from "../../shared/utils/indexnow";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),

  role: varchar("role", { length: 16, enum: ["user", "admin"] })
    .notNull()
    .default("user"),
  bannedAt: timestamp("banned_at", { withTimezone: true }),
  locale: varchar("locale", { length: 8, enum: ["de", "en"] }),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userProperties = pgTable(
  "user_properties",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.key] }),
    userIdIdx: index("user_properties_user_id_idx").on(table.userId),
  }),
);

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", {
    withTimezone: true,
  }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
    withTimezone: true,
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

/** Progress of deleting an account (RANKH-109); outlives the user row. */
export const accountDeletions = pgTable("account_deletions", {
  userId: text("user_id").primaryKey(),
  email: text("email"),
  name: text("name"),
  requestedBy: text("requested_by"),
  status: text("status", {
    enum: ["pending", "running", "failed", "done"],
  }).notNull(),
  step: text("step"),
  projectsTotal: integer("projects_total"),
  projectsDeleted: integer("projects_deleted").notNull().default(0),
  googleRevokeFailed: integer("google_revoke_failed").notNull().default(0),
  googleRevoked: integer("google_revoked").notNull().default(0),
  orphanUnitIds: jsonb("orphan_unit_ids").$type<number[]>(),
  lastError: text("last_error"),
  attempts: integer("attempts").notNull().default(0),
  requestedAt: timestamp("requested_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const workerTaskEvents = pgTable(
  "worker_task_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId()),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    source: text("source").notNull(),
    eventType: text("event_type").notNull(),
    taskName: text("task_name").notNull(),
    queueName: text("queue_name"),
    jobId: text("job_id"),
    cronExpression: text("cron_expression"),
    triggeredBy: text("triggered_by"),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    projectGscPropertyId: integer("project_gsc_property_id").references(
      () => projectGscProperties.id,
      { onDelete: "set null" },
    ),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("pending"),
    durationMs: integer("duration_ms"),
    attempts: integer("attempts"),
    summary: jsonb("summary"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    cuidUnique: uniqueIndex("worker_task_events_cuid_unique").on(table.cuid),
    createdAtIdx: index("worker_task_events_created_at_idx").on(
      table.createdAt.desc(),
    ),
    taskCreatedAtIdx: index("worker_task_events_task_created_at_idx").on(
      table.taskName,
      table.createdAt.desc(),
    ),
    statusCreatedAtIdx: index("worker_task_events_status_created_at_idx").on(
      table.status,
      table.createdAt.desc(),
    ),
    // worker_task_event.repo.ts#listBySerpKeywordId filters on this JSONB
    // extraction cast to int; none of the indexes above can serve it, so the
    // DataForSEO admin keyword-tasks panel sequentially scanned the whole
    // table. Partial because only SERP events carry the key at all -- the
    // planner proves the predicate from the strict `= ?` on the same
    // expression, verified with EXPLAIN before this was written.
    serpKeywordIdIdx: index("worker_task_events_serp_keyword_id_idx")
      .on(
        sql`((${table.summary}->>'serpKeywordId')::int)`,
        table.createdAt.desc(),
        table.id.desc(),
      )
      .where(sql`${table.summary}->>'serpKeywordId' IS NOT NULL`),
  }),
);

// Projects
/**
 * A named group of people (ADR-013). A team does not own anything: it is a
 * second source of roles for the properties put into it (`projects.team_id`).
 * `userId` is the owner of the team, who has no row in `team_members`. Deleted
 * with the owner's account, see migration 0107.
 */
export const teams = pgTable(
  "teams",
  {
    ...idColumns("teams"),
    name: text("name").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("teams_user_idx").on(table.userId),
  }),
);

export const projects = pgTable(
  "projects",
  {
    ...idColumns("projects"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /**
     * The team whose members also reach this project (ADR-013), at most one.
     * Null for a project in no team, and again after a change of owner.
     */
    teamId: bigint("team_id", { mode: "number" }).references(() => teams.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    rootUrl: text("root_url").notNull(),
    /**
     * Deprecated: no code reads or writes it, the device is chosen per run.
     * Kept in this release so the previous image still works after a
     * rollback; the next release drops it.
     */
    cwvDeviceProfile: text("cwv_device_profile").notNull().default("mobile"),
    cwvEnabled: boolean("cwv_enabled").notNull().default(true),
    renderingMode: text("rendering_mode").notNull().default("auto"),
    renderingDetectedAt: timestamp("rendering_detected_at"),
    // Optional per-project defaults for new tracked keywords; null falls back to
    // DEFAULT_SERP_LOCATION_CODE/DEFAULT_SERP_LANGUAGE (server/utils/serp-keywords.ts).
    defaultSerpLocationCode: integer("default_serp_location_code"),
    defaultSerpLanguageCode: text("default_serp_language_code"),
    // The project's own third-party profiles in normal form
    // (`instagram.com/brand`, see shared/utils/own-profiles.ts). Organic
    // results on them count as the project's own; matched at read time.
    ownProfileUrls: text("own_profile_urls").array().notNull().default([]),
    /**
     * Whether the project's mails go out at all (RANKH-81, stage 3). Every mail
     * about a project goes to its owner; the owner switches them off here. The
     * choice belongs to the property and resets when it changes hands.
     */
    mailsEnabled: boolean("mails_enabled").notNull().default(true),
    /**
     * The weekly ranking report only (RANKH-150); alerts and the other mails
     * follow `mailsEnabled`. Belongs to the owner and resets on a hand-over.
     */
    weeklyReportEnabled: boolean("weekly_report_enabled")
      .notNull()
      .default(true),
    // The own-domain backlink archive (RANKH-54): off | weekly | daily. Paid and
    // scheduled, so it starts only when the user switches it on.
    backlinkArchiveInterval: text("backlink_archive_interval")
      .$type<"off" | "weekly" | "daily">()
      .notNull()
      .default("off"),
    // Increases with every change of the interval, so a change that waited for
    // a paid seed request cannot overwrite a newer one (switching off wins).
    backlinkArchiveVersion: integer("backlink_archive_version")
      .notNull()
      .default(0),
    // Name of the Google business profile. Local pack entries link to Google
    // only, so this is what recognises the project among them.
    googleBusinessName: text("google_business_name"),
    ...timestamps,
  },
  (table) => ({
    // Only the FK constraint existed before -- no index -- so
    // project.repo.ts#listByUser and #listByUserAfterId (both filtered on
    // userId, the latter also ordered by id) full-scanned `projects` on
    // every call. `(user_id, id)` covers the equality filter and, for
    // listByUserAfterId, lets the planner satisfy `WHERE user_id = ? AND id
    // > ?  ORDER BY id` directly from the index.
    userIdIdx: index("projects_user_id_idx").on(table.userId, table.id),
    teamIdIdx: index("projects_team_idx").on(table.teamId),
  }),
);

/**
 * People besides the owner who may work in a project (RANKH-81). The owner is
 * `projects.user_id` and has no row here; a row carries only the two roles a
 * member can hold. Not `admin`: that word already means the instance-wide
 * `user.role = 'admin'`. What each role may do lives in
 * shared/utils/project-capabilities.ts, not in the database.
 */
export const projectMembers = pgTable(
  "project_members",
  {
    ...idColumns("project_members"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    /** Null once the inviting person's account is gone. */
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    projectUserUnique: uniqueIndex("project_members_project_user_unique").on(
      table.projectId,
      table.userId,
    ),
    userIdx: index("project_members_user_idx").on(table.userId),
    roleCheck: check(
      "project_members_role_check",
      sql`${table.role} IN ('editor', 'viewer')`,
    ),
  }),
);

/**
 * An open or used invitation to a project (RANKH-81, stage 2a). Only the
 * SHA-256 of the token is stored; the e-mail address is lower-cased and the
 * invitation can be accepted only by the account that owns it. `usedAt` and
 * `revokedAt` end it for good; a new invitation is a new row.
 */
export const projectInvitations = pgTable(
  "project_invitations",
  {
    ...idColumns("project_invitations"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    tokenSha256: text("token_sha256").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Null once the inviting person's account is gone. */
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex("project_invitations_token_sha256_unique").on(
      table.tokenSha256,
    ),
    projectIdx: index("project_invitations_project_idx").on(
      table.projectId,
      table.createdAt,
    ),
    roleCheck: check(
      "project_invitations_role_check",
      sql`${table.role} IN ('editor', 'viewer')`,
    ),
  }),
);

/**
 * A public, revocable link to one page view of a project, or to areas of it.
 * Only the SHA-256 of the token is stored. The target column that is set follows
 * `view`, `areas` is set for the view `project` alone;
 * `expiresAt` null means the link does not expire.
 */
export const projectShareLinks = pgTable(
  "project_share_links",
  {
    ...idColumns("project_share_links"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    view: text("view").$type<ShareView>().notNull(),
    areas: text("areas").array().$type<ShareArea[]>(),
    trackedKeywordId: bigint("tracked_keyword_id", {
      mode: "number",
    }).references(() => trackedKeywords.id, { onDelete: "cascade" }),
    trackedKeywordGroupId: bigint("tracked_keyword_group_id", {
      mode: "number",
    }).references(() => trackedKeywordGroups.id, { onDelete: "cascade" }),
    periodDays: integer("period_days").$type<SharePeriodDays>().notNull(),
    locale: text("locale").$type<ShareLocale>().notNull(),
    tokenSha256: text("token_sha256").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    /** Null once the creating person's account is gone. */
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex("project_share_links_token_sha256_unique").on(
      table.tokenSha256,
    ),
    projectIdx: index("project_share_links_project_idx").on(
      table.projectId,
      table.createdAt,
    ),
    viewCheck: check(
      "project_share_links_view_check",
      sql`${table.view} IN ('serp_keyword', 'serp_group', 'serp_overview', 'project')`,
    ),
    targetCheck: check(
      "project_share_links_target_check",
      sql`(${table.trackedKeywordId} IS NOT NULL) = (${table.view} = 'serp_keyword') AND (${table.trackedKeywordGroupId} IS NOT NULL) = (${table.view} = 'serp_group')`,
    ),
    areasCheck: check(
      "project_share_links_areas_check",
      sql`(${table.areas} IS NOT NULL) = (${table.view} = 'project') AND (${table.areas} IS NULL OR (cardinality(${table.areas}) > 0 AND ${table.areas} <@ ARRAY['search_performance', 'serp_tracking', 'onpage']::text[]))`,
    ),
    periodCheck: check(
      "project_share_links_period_check",
      sql`${table.periodDays} IN (28, 90, 365)`,
    ),
    localeCheck: check(
      "project_share_links_locale_check",
      sql`${table.locale} IN ('de', 'en')`,
    ),
  }),
);

/**
 * People in a team besides its owner (ADR-013). Same two roles as
 * `project_members`; they apply to every property in the team.
 */
export const teamMembers = pgTable(
  "team_members",
  {
    ...idColumns("team_members"),
    teamId: bigint("team_id", { mode: "number" })
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    /** Null once the inviting person's account is gone. */
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    teamUserUnique: uniqueIndex("team_members_team_user_unique").on(
      table.teamId,
      table.userId,
    ),
    userIdx: index("team_members_user_idx").on(table.userId),
    roleCheck: check(
      "team_members_role_check",
      sql`${table.role} IN ('editor', 'viewer')`,
    ),
  }),
);

/** An invitation to a team, built and ruled like `projectInvitations`. */
export const teamInvitations = pgTable(
  "team_invitations",
  {
    ...idColumns("team_invitations"),
    teamId: bigint("team_id", { mode: "number" })
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    tokenSha256: text("token_sha256").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Null once the inviting person's account is gone. */
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex("team_invitations_token_sha256_unique").on(
      table.tokenSha256,
    ),
    teamIdx: index("team_invitations_team_idx").on(
      table.teamId,
      table.createdAt,
    ),
    roleCheck: check(
      "team_invitations_role_check",
      sql`${table.role} IN ('editor', 'viewer')`,
    ),
  }),
);

export const performanceAnnotations = pgTable(
  "performance_annotations",
  {
    ...idColumns("performance_annotations"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    note: text("note").notNull(),
    kind: text("kind").notNull().default("note"),
    status: text("status"),
    priority: text("priority"),
    evidence: jsonb("evidence"),
    createdByClientId: text("created_by_client_id"),
    idempotencyKey: text("idempotency_key"),
    ...timestamps,
  },
  (table) => ({
    projectDateIdx: index("performance_annotations_project_date_idx").on(
      table.projectId,
      table.date,
    ),
    userProjectIdx: index("performance_annotations_user_project_idx").on(
      table.userId,
      table.projectId,
    ),
    userProjectIdempotencyIdx: uniqueIndex(
      "performance_annotations_user_project_idempotency_idx",
    ).on(table.userId, table.projectId, table.idempotencyKey),
  }),
);

export const performanceAnnotationKeywords = pgTable(
  "performance_annotation_keywords",
  {
    annotationId: integer("annotation_id")
      .notNull()
      .references(() => performanceAnnotations.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.annotationId, table.keyword] }),
    keywordIdx: index("performance_annotation_keywords_keyword_idx").on(
      table.keyword,
    ),
  }),
);

export const performanceAnnotationPages = pgTable(
  "performance_annotation_pages",
  {
    annotationId: integer("annotation_id")
      .notNull()
      .references(() => performanceAnnotations.id, { onDelete: "cascade" }),
    page: text("page").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.annotationId, table.page] }),
    pageIdx: index("performance_annotation_pages_page_idx").on(table.page),
  }),
);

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

// Google Analytics 4 OAuth connections (per user). Same shape as
// gsc_connections; a separate table because the consent is separate (RANKH-65).
export const gaConnections = pgTable("ga_connections", {
  ...idColumns("ga_connections"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  googleAccountEmail: text("google_account_email").notNull(),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
  scopes: text("scopes").array().notNull(),
  /** Access token expiry; see gsc_connections.expires_at. */
  expiresAt: timestamp("expires_at").notNull(),
  /** Set when Google refuses the refresh token; cleared on reconnect. */
  reauthRequiredAt: timestamp("reauth_required_at", { withTimezone: true }),
  ...timestamps,
});

export type AnalyticsSyncNotesColumn = {
  sampled: boolean;
  thresholded: boolean;
  otherRow: boolean;
  /** Missing in rows stored before the note existed. */
  segmentEmpty?: boolean;
};

// Matomo, Plausible and Umami are reached with a token (RANKH-65b), not with
// an OAuth grant; ga_connections stays for Google.
export const analyticsTokenConnections = pgTable(
  "analytics_token_connections",
  {
    ...idColumns("analytics_token_connections"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").$type<AnalyticsTokenProviderId>().notNull(),
    /** Null for the hosted service of the source. */
    baseUrl: text("base_url"),
    label: text("label").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    /** Set when the source refuses the token; cleared when it is replaced. */
    reauthRequiredAt: timestamp("reauth_required_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("analytics_token_connections_user_idx").on(table.userId),
    providerCheck: check(
      "analytics_token_connections_provider_check",
      sql`${table.provider} IN ('matomo', 'plausible', 'umami')`,
    ),
  }),
);

// The one analytics source of a project.
export const projectAnalyticsSources = pgTable(
  "project_analytics_sources",
  {
    ...idColumns("project_analytics_sources"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    provider: text("provider").$type<AnalyticsProviderId>().notNull(),
    /** Google sources; null after a disconnect that kept the stored days. */
    gaConnectionId: integer("ga_connection_id").references(
      () => gaConnections.id,
      { onDelete: "set null" },
    ),
    /** All other sources; null after a disconnect that kept the stored days. */
    tokenConnectionId: integer("token_connection_id").references(
      () => analyticsTokenConnections.id,
      { onDelete: "set null" },
    ),
    /** The instance the site is on; null for Google and hosted services. */
    baseUrl: text("base_url"),
    /** The GA4 property id, the Matomo site id, the domain or website id. */
    siteId: text("site_id").notNull(),
    siteName: text("site_name").notNull(),
    accountName: text("account_name"),
    currency: text("currency"),
    timeZone: text("time_zone"),
    backfillMonths: integer("backfill_months").notNull().default(14),
    /** `queued` | `running` | `completed` | `failed` */
    backfillStatus: text("backfill_status").notNull().default("queued"),
    lastSyncAt: timestamp("last_sync_at"),
    lastSyncStatus: text("last_sync_status"),
    lastSyncNotes: jsonb("last_sync_notes").$type<AnalyticsSyncNotesColumn>(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    projectUniqueIdx: uniqueIndex(
      "project_analytics_sources_project_unique",
    ).on(table.projectId),
    providerCheck: check(
      "project_analytics_sources_provider_check",
      sql`${table.provider} IN ('google', 'matomo', 'plausible', 'umami')`,
    ),
    connectionCheck: check(
      "project_analytics_sources_connection_check",
      sql`(${table.provider} = 'google' AND ${table.tokenConnectionId} IS NULL) OR (${table.provider} <> 'google' AND ${table.gaConnectionId} IS NULL)`,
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

export const mcpOauthClients = pgTable(
  "mcp_oauth_clients",
  {
    ...idColumns("mcp_oauth_clients"),
    clientId: text("client_id").notNull(),
    clientSecretHash: text("client_secret_hash"),
    clientName: text("client_name").notNull(),
    verifiedOrigin: text("verified_origin"),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
    grantTypes: text("grant_types").array().notNull(),
    responseTypes: text("response_types").array().notNull(),
    scope: text("scope").notNull(),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method")
      .notNull()
      .default("none"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => ({
    clientIdIdx: uniqueIndex("mcp_oauth_clients_client_id_idx").on(
      table.clientId,
    ),
  }),
);

export const mcpOauthConsents = pgTable(
  "mcp_oauth_consents",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => ({
    clientUserResourceIdx: index(
      "mcp_oauth_consents_client_user_resource_idx",
    ).on(table.clientId, table.userId, table.resource),
  }),
);

export const mcpOauthAuthorizationCodes = pgTable(
  "mcp_oauth_authorization_codes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    codeHash: text("code_hash").notNull(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull(),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    consentId: integer("consent_id").references(() => mcpOauthConsents.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    codeHashIdx: uniqueIndex("mcp_oauth_authorization_codes_code_hash_idx").on(
      table.codeHash,
    ),
  }),
);

export const mcpOauthRefreshTokens = pgTable(
  "mcp_oauth_refresh_tokens",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tokenHash: text("token_hash").notNull(),
    familyId: text("family_id").notNull(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    tokenHashIdx: uniqueIndex("mcp_oauth_refresh_tokens_token_hash_idx").on(
      table.tokenHash,
    ),
    familyIdIdx: index("mcp_oauth_refresh_tokens_family_id_idx").on(
      table.familyId,
    ),
  }),
);

export const mcpToolInvocations = pgTable(
  "mcp_tool_invocations",
  {
    ...idColumns("mcp_tool_invocations"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    toolName: text("tool_name").notNull(),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    requestId: text("request_id").notNull(),
    scopes: text("scopes").array().notNull(),
    status: text("status").notNull(),
    durationMs: integer("duration_ms"),
    inputHash: text("input_hash"),
    outputSummary: text("output_summary"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    userCreatedAtIdx: index("mcp_tool_invocations_user_created_at_idx").on(
      table.userId,
      table.createdAt.desc(),
    ),
    clientCreatedAtIdx: index("mcp_tool_invocations_client_created_at_idx").on(
      table.clientId,
      table.createdAt.desc(),
    ),
  }),
);

// A user's own bearer keys for MCP clients without OAuth. Of a key only the
// SHA-256 and a short hint are stored. `projectIds` null means every project of the user; an array
// is the selection, and a deleted project simply stops matching.
export const mcpApiKeys = pgTable(
  "mcp_api_keys",
  {
    ...idColumns("mcp_api_keys"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    // The first characters after the prefix, so a user can tell keys apart.
    keyHint: text("key_hint").notNull(),
    scopes: text("scopes").array().notNull(),
    projectIds: bigint("project_ids", { mode: "number" }).array(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    keyHashIdx: uniqueIndex("mcp_api_keys_key_hash_idx").on(table.keyHash),
    userIdIdx: index("mcp_api_keys_user_id_idx").on(table.userId),
  }),
);

export const adminMcpInvocations = pgTable(
  "admin_mcp_invocations",
  {
    id: serial("id").primaryKey(),
    principal: text("principal").notNull(),
    sessionId: text("session_id"),
    toolName: text("tool_name").notNull(),
    requestId: text("request_id").notNull(),
    inputHash: text("input_hash").notNull(),
    outputSummary: text("output_summary").notNull(),
    status: text("status").notNull(),
    wasConfirmed: boolean("was_confirmed").default(false).notNull(),
    durationMs: integer("duration_ms"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    toolCreatedIdx: index("admin_mcp_invocations_tool_created_idx").on(
      table.toolName,
      table.createdAt,
    ),
  }),
);

export const mcpProjectContexts = pgTable(
  "mcp_project_contexts",
  {
    ...idColumns("mcp_project_contexts"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    contextKey: text("context_key").notNull(),
    content: text("content").notNull(),
    contentType: text("content_type").notNull().default("text/markdown"),
    visibility: text("visibility").notNull().default("private"),
    sourceClientId: text("source_client_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectUserKeyIdx: uniqueIndex(
      "mcp_project_contexts_project_user_key_idx",
    ).on(table.projectId, table.userId, table.contextKey),
  }),
);

// Editable extra brand patterns of a project (RANKH-62). The brand name and its
// variants come from the project context; these rows add `contains`, `exact`
// and `starts_with` patterns, each either marking queries as brand or taking
// them out of it. Applied to stored rows, so a change needs no resync.
export const projectBrandRules = pgTable(
  "project_brand_rules",
  {
    ...idColumns("project_brand_rules"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    effect: text("effect", { enum: ["brand", "not_brand"] }).notNull(),
    mode: text("mode", {
      enum: ["contains", "exact", "starts_with"],
    }).notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    uniqueRule: uniqueIndex("project_brand_rules_unique").on(
      table.projectId,
      table.effect,
      table.mode,
      table.normalizedTerm,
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

// Relations
export const projectsRelations = relations(projects, ({ many, one }) => ({
  gscProperties: many(projectGscProperties),
  syncJobs: many(syncJobs),
  syncEvents: many(syncEvents),
  pages: many(pages),
  cwvRuns: many(cwvRuns),
  user: one(user, { fields: [projects.userId], references: [user.id] }),
}));

export const projectGscPropertiesRelations = relations(
  projectGscProperties,
  ({ one, many }) => ({
    project: one(projects, {
      fields: [projectGscProperties.projectId],
      references: [projects.id],
    }),
    gscConnection: one(gscConnections, {
      fields: [projectGscProperties.gscConnectionId],
      references: [gscConnections.id],
    }),
    syncJobs: many(syncJobs),
    syncEvents: many(syncEvents),
  }),
);

export const projectAnalyticsSourcesRelations = relations(
  projectAnalyticsSources,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectAnalyticsSources.projectId],
      references: [projects.id],
    }),
    gaConnection: one(gaConnections, {
      fields: [projectAnalyticsSources.gaConnectionId],
      references: [gaConnections.id],
    }),
    tokenConnection: one(analyticsTokenConnections, {
      fields: [projectAnalyticsSources.tokenConnectionId],
      references: [analyticsTokenConnections.id],
    }),
  }),
);

// Analytics hypertables: organic-search numbers per day (analytics_daily) and
// per day and landing page (analytics_daily_landing_page), whatever the source.
// The engagement rate is not stored; it is engaged_sessions / sessions at read
// time. A metric the source does not measure is null, never 0.
export const analyticsDaily = pgTable(
  "analytics_daily",
  {
    analyticsSourceId: integer("project_analytics_source_id")
      .notNull()
      .references(() => projectAnalyticsSources.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    sessions: integer("sessions").notNull(),
    activeUsers: integer("active_users").notNull(),
    engagedSessions: integer("engaged_sessions"),
    keyEvents: integer("key_events"),
    revenue: numeric("revenue", {
      precision: 18,
      scale: 4,
      mode: "number",
    }),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("analytics_daily_unique").on(
      table.analyticsSourceId,
      table.date,
    ),
  }),
);

export const analyticsDailyLandingPage = pgTable(
  "analytics_daily_landing_page",
  {
    analyticsSourceId: integer("project_analytics_source_id")
      .notNull()
      .references(() => projectAnalyticsSources.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    host: text("host").notNull(),
    /** Path without query string. */
    landingPath: text("landing_path").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    sessions: integer("sessions").notNull(),
    activeUsers: integer("active_users").notNull(),
    engagedSessions: integer("engaged_sessions"),
    keyEvents: integer("key_events"),
    revenue: numeric("revenue", {
      precision: 18,
      scale: 4,
      mode: "number",
    }),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("analytics_daily_landing_page_unique").on(
      table.analyticsSourceId,
      table.date,
      table.host,
      table.landingPath,
    ),
    pageIdx: index("analytics_daily_landing_page_page_idx").on(
      table.analyticsSourceId,
      table.pageId,
      table.date,
    ),
    // Deleting a page sets page_id to null here.
    pageIdIdx: index("analytics_daily_landing_page_page_id_idx").on(
      table.pageId,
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

// Relations for pages
export const pagesRelations = relations(pages, ({ one, many }) => ({
  project: one(projects, {
    fields: [pages.projectId],
    references: [projects.id],
  }),
  targetKeywordQueries: many(keywordQueries),
  stateEvents: many(pageStateEvents),
  cwvRuns: many(cwvRuns),
}));

export const keywordQueriesRelations = relations(keywordQueries, ({ one }) => ({
  project: one(projects, {
    fields: [keywordQueries.projectId],
    references: [projects.id],
  }),
  targetPage: one(pages, {
    fields: [keywordQueries.targetPageId],
    references: [pages.id],
  }),
}));

export const pageStateEventsRelations = relations(
  pageStateEvents,
  ({ one }) => ({
    page: one(pages, {
      fields: [pageStateEvents.pageId],
      references: [pages.id],
    }),
    project: one(projects, {
      fields: [pageStateEvents.projectId],
      references: [projects.id],
    }),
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

// Relations for cwv_runs
export const cwvRunsRelations = relations(cwvRuns, ({ one }) => ({
  page: one(pages, {
    fields: [cwvRuns.pageId],
    references: [pages.id],
  }),
  project: one(projects, {
    fields: [cwvRuns.projectId],
    references: [projects.id],
  }),
}));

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

export const projectSnapshots = pgTable(
  "project_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    metrics: jsonb("metrics").notNull(),
    vs30dAgo: jsonb("vs_30d_ago"),
  },
  (table) => ({
    projectDateCalcIdx: index("project_snapshots_project_date_calc_idx").on(
      table.projectId,
      table.validForDate.desc(),
      table.calculatedAt.desc(),
    ),
  }),
);

// query_snapshots: top queries with 30-day trends and volatility
export const querySnapshots = pgTable(
  "query_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position"),
  },
  (table) => ({
    projectDateIdx: index("query_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_snapshots_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);

// page_snapshots: page-level trends and stability metrics
export const pageSnapshots = pgTable(
  "page_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "cascade",
    }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    statusCode: integer("status_code"),
    renderingMode: text("rendering_mode"),
    avgCwvScore: integer("avg_cwv_score"),
  },
  (table) => ({
    projectDateIdx: index("page_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    pageDateIdx: index("page_snapshots_page_date_idx").on(
      table.pageId,
      table.validForDate.desc(),
    ),
  }),
);

// query_volatilities: query ranking stability and variance metrics
export const queryVolatilities = pgTable(
  "query_volatilities",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    windowDays: integer("window_days").notNull().default(30),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    positionDelta: real("position_delta"),
    clicksDelta: real("clicks_delta"),
    impressionsDelta: real("impressions_delta"),
    volatilityScore: real("volatility_score"),
  },
  (table) => ({
    projectDateIdx: index("query_volatilities_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_volatilities_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);

// ─────────────────────────────────────────────────────────────────────────
// SERP Rank Tracker (Phase 0/1)
//
// Two-layer keyword model (see docs/superpowers/specs/2026-07-15-serp-rank-
// tracker-suite-design.md §3.1):
//   - serp_keywords  = TECHNICAL unit, global/project-agnostic, deduplicated on
//     (normalized_keyword, location_code, language_code, device). One row → one
//     DataForSEO task/day → shared by every project tracking the same term.
//   - tracked_keywords = PROJECT layer, references a serp_keyword and adds
//     project context (target page, source, active).
// The raw top-100 (serp_rankings) hangs off the technical unit, not the project.
// Search volume (keyword_search_volume) is device-independent.
// ─────────────────────────────────────────────────────────────────────────

// Technical tracking unit — the deduplicated SERP fetch target.
export const serpKeywords = pgTable(
  "serp_keywords",
  {
    ...idColumns("serp_keywords"),
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").notNull().default("desktop"),
    // Resolved cadence: MAX(fetch_frequency) across active tracked_keywords
    // referencing this unit. Not directly user-editable — recomputed by
    // recomputeSerpKeywordFrequency() whenever a tracked_keywords row changes.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
    // How often the SERP is measured; drives the daily enqueue cron.
    active: boolean("active").notNull().default(true),
    lastEnqueuedAt: timestamp("last_enqueued_at", { withTimezone: true }),
    lastMeasuredAt: timestamp("last_measured_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    unitUnique: uniqueIndex("serp_keywords_unit_unique").on(
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
      table.device,
    ),
    activeIdx: index("serp_keywords_active_idx").on(
      table.active,
      table.lastEnqueuedAt,
    ),
  }),
);

// One row per DataForSEO task dispatched for a serp_keywords unit. Not a
// column on serp_keywords (that table is pure current-state) — this is
// operational dispatch/retrieval bookkeeping, consumed by the reconcile
// sweep to find tasks that never got a working postback. retrieved_at is
// set whether the import happened via postback or reconcile, so a task
// never shows up as "still open" after either path succeeds.
export const serpTaskLog = pgTable(
  "serp_task_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    providerTaskId: text("provider_task_id").notNull(),
    enqueuedAt: timestamp("enqueued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    // Terminal marker for a task the reconcile sweep gave up on (past the
    // 3-day retry window, never retrieved). Distinct from retrieved_at: the
    // task never delivered a result. Presence removes the row from the open
    // index and from the stale-row sweep so it stops being re-task_get'd.
    abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
    // What the provider reported for this task: the `cost` of the task_post
    // answer, overwritten by the cost of the retrieved result when that is
    // non-null. Null for tasks posted before the ledger existed.
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    providerTaskIdUnique: uniqueIndex(
      "serp_task_log_provider_task_id_unique",
    ).on(table.providerTaskId),
    openIdx: index("serp_task_log_open_idx")
      .on(table.enqueuedAt)
      .where(
        sql`${table.retrievedAt} IS NULL AND ${table.abandonedAt} IS NULL`,
      ),
  }),
);

// One row per switch of a unit's resolved cadence, so past days are judged by
// the cadence they had and not by the current one.
export const serpKeywordFrequencyChanges = pgTable(
  "serp_keyword_frequency_changes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id").notNull(),
    previousFrequency: text("previous_frequency").notNull(),
    fetchFrequency: text("fetch_frequency").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // Named by hand: the generated name exceeds Postgres' 63 characters.
    serpKeywordFk: foreignKey({
      name: "serp_keyword_frequency_changes_unit_fk",
      columns: [table.serpKeywordId],
      foreignColumns: [serpKeywords.id],
    }).onDelete("cascade"),
    unitIdx: index("serp_keyword_frequency_changes_unit_idx").on(
      table.serpKeywordId,
      table.changedAt,
    ),
  }),
);

// Project-scoped keyword the user chose to track; references the technical unit.
export const trackedKeywords = pgTable(
  "tracked_keywords",
  {
    ...idColumns("tracked_keywords"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    // Denormalized copy so project lists render without a join to serp_keywords.
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    source: text("source").notNull().default("manual"), // manual | gsc
    targetPageId: integer("target_page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    targetPageUrl: text("target_page_url"),
    groupId: integer("group_id").references(() => trackedKeywordGroups.id, {
      onDelete: "set null",
    }),
    active: boolean("active").notNull().default(true),
    // Project's own cadence choice for this keyword: low|medium|high. See
    // shared/utils/serp-fetch-frequency.ts for the type and ordering.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
    // When this tracking last became active (set on false -> true, see
    // tracked-keyword.repo.ts `update`). The reconcile sweep reads it so a
    // paused unit gets no placeholder for the days it was not measured.
    activatedAt: timestamp("activated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Newest measurement day (UTC, compared with serp_rankings.date) the
    // ranking-alert run has evaluated; NULL = never. See migration 0041 and
    // server/services/notifications/alert-freshness.ts.
    alertEvaluatedThrough: date("alert_evaluated_through"),
    ...timestamps,
  },
  (table) => ({
    projectSerpUnique: uniqueIndex("tracked_keywords_project_serp_unique").on(
      table.projectId,
      table.serpKeywordId,
    ),
    projectIdx: index("tracked_keywords_project_idx").on(table.projectId),
    serpKeywordIdx: index("tracked_keywords_serp_keyword_idx").on(
      table.serpKeywordId,
    ),
  }),
);

export const trackedKeywordGroups = pgTable(
  "tracked_keyword_groups",
  {
    ...idColumns("tracked_keyword_groups"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex(
      "tracked_keyword_groups_project_name_unique",
    ).on(table.projectId, table.name),
    projectIdx: index("tracked_keyword_groups_project_idx").on(table.projectId),
  }),
);

export const trackedKeywordGroupRules = pgTable(
  "tracked_keyword_group_rules",
  {
    ...idColumns("tracked_keyword_group_rules"),
    groupId: integer("group_id")
      .notNull()
      .references(() => trackedKeywordGroups.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    groupModeTermUnique: uniqueIndex(
      "tracked_keyword_group_rules_group_mode_term_unique",
    ).on(table.groupId, table.mode, table.normalizedTerm),
    groupIdx: index("tracked_keyword_group_rules_group_idx").on(table.groupId),
  }),
);

export const trackedCompetitors = pgTable(
  "tracked_competitors",
  {
    ...idColumns("tracked_competitors"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    label: text("label"),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitors_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitors_project_idx").on(table.projectId),
  }),
);

export const trackedCompetitorDeclines = pgTable(
  "tracked_competitor_declines",
  {
    ...idColumns("tracked_competitor_declines"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitor_declines_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitor_declines_project_idx").on(
      table.projectId,
    ),
  }),
);

// T1 raw hypertable — the measured SERP for a technical unit on a given day.
// Keyed on serp_keyword_id (not project): the top-100 is identical for everyone.
export const serpRankings = pgTable(
  "serp_rankings",
  {
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    // Domain/rank of the #1 organic result that day (items[0]), null only for
    // a day with zero organic items. Convenience for "who holds #1" rollups —
    // the full per-domain breakdown still lives in `items`. Rows written
    // before this was populated have both columns null.
    topDomain: text("top_domain"),
    topDomainRank: integer("top_domain_rank"),
    // Full parsed organic top-100 for the day: [{ rank, url, domain, title }],
    // plus optional per-item extras (description/breadcrumb/rankAbsolute/
    // isFeaturedSnippet/highlighted/links) added later — historical rows
    // predate these keys, so every reader must treat them as possibly absent.
    items: jsonb("items").notNull(),
    // SERP feature flags present that day: ["featured_snippet","people_also_ask"].
    features: text("features").array().notNull().default([]),
    // Non-organic feature-block entries with position + owner where DataForSEO
    // provides one: [{ type, rank, domain, url, title }]. Empty for rows
    // fetched before this was added. See parseSerpPayload for what's captured
    // per feature type.
    featureItems: jsonb("feature_items").notNull().default([]),
    // The AI overview's answer: [{ title, text, sourceUrls }]. Null = not read
    // (rows written before this column and not reprocessed since).
    aiOverviewSections: jsonb("ai_overview_sections"),
    resultCount: integer("result_count").notNull().default(0),
    // SERP-level metadata straight off the task result row.
    seResultsCount: integer("se_results_count"),
    checkUrl: text("check_url"),
    itemTypes: text("item_types").array().notNull().default([]),
    spellCorrection: text("spell_correction"),
    refinementChips: text("refinement_chips").array().notNull().default([]),
    providerTaskId: text("provider_task_id"),
    // Key into the `serpRaw` unstorage mount holding the untouched postback
    // JSON, for reprocessing if parsing logic changes later. Null for
    // rankings written before this was added.
    rawStorageKey: text("raw_storage_key"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("serp_rankings_unique").on(
      table.serpKeywordId,
      table.date,
    ),
    keywordDateIdx: index("serp_rankings_keyword_date_idx").on(
      table.serpKeywordId,
      table.date.desc(),
    ),
  }),
);

// The project's own place in a stored SERP, computed once when the SERP is
// stored. T1 hypertable keyed on the DOMAIN, not on a project: the own position
// depends on the technical unit and the domain only, so projects that track the
// same domain share rows, and a project that changes its domain needs rows for
// the new domain only. One row per (unit, domain, day) whenever the day has a
// serp_rankings row: `rank` null means "measured, not in the stored top list"
// and is distinct from "no row" (not computed yet, readers fall back to
// serp_rankings.items). Values are exactly what `ownItemForDomain` and
// `ownDuplicateUrls` give for that day's items (server/services/serp/own-position.ts).
export const serpOwnPositions = pgTable(
  "serp_own_positions",
  {
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    // Comparable form of the project domain: punycode, lower case, no www.
    domain: text("domain").notNull(),
    date: date("date").notNull(),
    // Best organic rank of the domain that day; null when it is not in the list.
    rank: integer("rank"),
    // URL and title of that best item; null together with rank.
    url: text("url"),
    title: text("title"),
    // Every own URL on the SERP when there is more than one (cannibalization),
    // otherwise empty.
    duplicateUrls: text("duplicate_urls").array().notNull().default([]),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // Serves the range read and the latest-per-(unit, domain) read (a backward
    // scan of the same index).
    unique: uniqueIndex("serp_own_positions_unique").on(
      table.serpKeywordId,
      table.domain,
      table.date,
    ),
  }),
);

// Per-measurement diagnostics — one row per technical unit and UTC day (see
// migration 0038). `depth_fetched` is the GAPLESS depth from position 1, so an
// absent own domain only means "not ranking" when status = 'ok'. No position
// column: the unit is shared across projects, the own position is derived from
// serp_rankings.items for a project domain at read time.
export const serpMeasurements = pgTable(
  "serp_measurements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    // ok | partial | failed | empty | unknown_legacy (CHECK in the migration).
    status: text("status").notNull(),
    depthRequested: integer("depth_requested").notNull(),
    depthFetched: integer("depth_fetched"),
    pagesRequested: integer("pages_requested").notNull(),
    pagesOk: integer("pages_ok").notNull(),
    failedPages: integer("failed_pages").array().notNull().default([]),
    provider: text("provider").notNull().default("dataforseo"),
    providerTaskId: text("provider_task_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    retryCount: integer("retry_count").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    serpFeatures: jsonb("serp_features"),
    // DataForSEO's poisoned-SERP check swapped in results from Google's Web mode
    // (`from_web`): the first answer for this day was a poisoned page.
    restoredFromWeb: boolean("restored_from_web").notNull().default(false),
  },
  (table) => ({
    unitDateUnique: uniqueIndex("serp_measurements_unit_date_unique").on(
      table.serpKeywordId,
      table.date,
    ),
    dateIdx: index("serp_measurements_date_idx").on(table.date),
  }),
);

// Search volume from DataForSEO Keywords Data API (Google Ads). Device-
// independent; attaches to the (normalized_keyword, location, language) unit.
export const keywordSearchVolume = pgTable(
  "keyword_search_volume",
  {
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    searchVolume: integer("search_volume"),
    cpc: real("cpc"),
    competitionIndex: integer("competition_index"),
    competition: text("competition"), // DataForSEO's LOW|MEDIUM|HIGH label
    lowTopOfPageBid: real("low_top_of_page_bid"),
    highTopOfPageBid: real("high_top_of_page_bid"),
    monthlySearches: jsonb("monthly_searches"), // [{ year, month, searchVolume }]
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("keyword_search_volume_unique").on(
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
    ),
  }),
);

export const serpKeywordsRelations = relations(serpKeywords, ({ many }) => ({
  trackedKeywords: many(trackedKeywords),
  rankings: many(serpRankings),
}));

export const trackedKeywordsRelations = relations(
  trackedKeywords,
  ({ one }) => ({
    project: one(projects, {
      fields: [trackedKeywords.projectId],
      references: [projects.id],
    }),
    serpKeyword: one(serpKeywords, {
      fields: [trackedKeywords.serpKeywordId],
      references: [serpKeywords.id],
    }),
    targetPage: one(pages, {
      fields: [trackedKeywords.targetPageId],
      references: [pages.id],
    }),
  }),
);

export const serpRankingsRelations = relations(serpRankings, ({ one }) => ({
  serpKeyword: one(serpKeywords, {
    fields: [serpRankings.serpKeywordId],
    references: [serpKeywords.id],
  }),
}));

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

// Cached copies of DataForSEO's location/language reference lists (refreshed
// via the dataforseo-locations-sync worker task, manual or monthly cron).
export const dataforseoLocations = pgTable(
  "dataforseo_locations",
  {
    ...idColumns("dataforseo_locations"),
    locationCode: integer("location_code").notNull(),
    locationName: text("location_name").notNull(),
    locationCodeParent: integer("location_code_parent"),
    countryIsoCode: text("country_iso_code").notNull(),
    locationType: text("location_type").notNull(),
    // Derived at sync time: DataForSEO's per-location language data, or the
    // country-iso-code fallback map for gaps/ambiguous multi-language countries.
    defaultLanguageCode: text("default_language_code").notNull(),
    // Languages the provider's research (Labs) data covers for this location,
    // from the monthly locations sync. NULL = not covered (RANKH-49).
    labsLanguageCodes: text("labs_language_codes").array(),
    ...timestamps,
  },
  (table) => ({
    locationCodeUnique: uniqueIndex("dataforseo_locations_code_unique").on(
      table.locationCode,
    ),
    typeIdx: index("dataforseo_locations_type_idx").on(table.locationType),
    countryTypeIdx: index("dataforseo_locations_country_type_idx").on(
      table.countryIsoCode,
      table.locationType,
    ),
  }),
);

export const dataforseoLanguages = pgTable(
  "dataforseo_languages",
  {
    ...idColumns("dataforseo_languages"),
    languageCode: text("language_code").notNull(),
    languageName: text("language_name").notNull(),
    ...timestamps,
  },
  (table) => ({
    languageCodeUnique: uniqueIndex("dataforseo_languages_code_unique").on(
      table.languageCode,
    ),
  }),
);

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

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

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

// ---------------------------------------------------------------------------
// Provider gateway (ADR-010): response cache and cost ledger.
// ---------------------------------------------------------------------------

/**
 * The actual provider cost: what the instance pays, once per billed call or
 * task. What a project is charged lives in `provider_charges`.
 */
export const providerCostEntries = pgTable(
  "provider_cost_entries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** `project` when at least one charge belongs to it, `system` when none does. */
    scope: text("scope").$type<"project" | "system">().notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** The `asSystem(...)` reason, or null for a user actor. */
    actorReason: text("actor_reason"),
    provider: text("provider").notNull(),
    feature: text("feature").notNull(),
    endpoint: text("endpoint").notNull(),
    units: integer("units").notNull().default(1),
    /** Exactly what the provider reported; never a price from the price table. */
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    cached: boolean("cached").notNull().default(false),
    externalTaskId: text("external_task_id"),
    /** Set on an adjustment: the entry whose cost this one corrects. */
    adjustsEntryId: bigint("adjusts_entry_id", { mode: "number" }).references(
      (): AnyPgColumn => providerCostEntries.id,
      { onDelete: "cascade" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // A re-delivered or re-imported task is a no-op.
    externalTaskUnique: uniqueIndex(
      "provider_cost_entries_external_task_unique",
    )
      .on(table.provider, table.externalTaskId)
      .where(
        sql`${table.externalTaskId} is not null and ${table.cached} = false and ${table.adjustsEntryId} is null`,
      ),
    createdIdx: index("provider_cost_entries_created_idx").on(
      table.createdAt.desc(),
    ),
    adjustsIdx: index("provider_cost_entries_adjusts_idx")
      .on(table.adjustsEntryId)
      .where(sql`${table.adjustsEntryId} is not null`),
  }),
);

/**
 * What one project is charged for an entry: the full price of the task for that
 * project alone. `project_id` is set to null when the project is deleted, so
 * cost history survives.
 *
 * Deliberately NOT `NULLS NOT DISTINCT` (unlike the draft in RANKH-42): two
 * deleted projects charged for the same shared task would both become null and
 * the second deletion would fail on the unique key.
 */
export const providerCharges = pgTable(
  "provider_charges",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    entryId: bigint("entry_id", { mode: "number" })
      .notNull()
      .references(() => providerCostEntries.id, { onDelete: "cascade" }),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    feature: text("feature").notNull(),
    chargedUsd: numeric("charged_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    entryProjectUnique: uniqueIndex("provider_charges_entry_project_unique").on(
      table.entryId,
      table.projectId,
    ),
    projectCreatedIdx: index("provider_charges_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    createdIdx: index("provider_charges_created_idx").on(
      table.createdAt.desc(),
    ),
  }),
);

/**
 * The charged amount per day, project, provider and feature. Every sum the
 * admin views and the spend limits read comes from here, never from the ledger.
 * `project_id` has no foreign key on purpose: a deleted project keeps its rows,
 * and a set-null cascade would merge rows of different projects into one key.
 * Days are UTC.
 */
export const providerCostDaily = pgTable(
  "provider_cost_daily",
  {
    day: date("day").notNull(),
    projectId: integer("project_id"),
    provider: text("provider").notNull(),
    feature: text("feature").notNull(),
    chargedUsd: numeric("charged_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    calls: integer("calls").notNull().default(0),
    cachedCalls: integer("cached_calls").notNull().default(0),
  },
  (table) => ({
    unique: unique("provider_cost_daily_unique")
      .on(table.day, table.projectId, table.provider, table.feature)
      .nullsNotDistinct(),
  }),
);

/**
 * What each account was charged per UTC day, by the owner a project had when
 * the request started. No foreign key: see `spendReservations.ownerId`.
 */
export const accountSpendDaily = pgTable(
  "account_spend_daily",
  {
    day: date("day").notNull(),
    userId: text("user_id").notNull(),
    chargedUsd: numeric("charged_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.day, table.userId] }),
  }),
);

/** The actual provider cost per day, scope, provider and feature (UTC days). */
export const providerActualDaily = pgTable(
  "provider_actual_daily",
  {
    day: date("day").notNull(),
    scope: text("scope").$type<"project" | "system">().notNull(),
    provider: text("provider").notNull(),
    feature: text("feature").notNull(),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8, mode: "number" })
      .notNull()
      .default(0),
    calls: integer("calls").notNull().default(0),
    cachedCalls: integer("cached_calls").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({
      columns: [table.day, table.scope, table.provider, table.feature],
    }),
  }),
);

/**
 * A paid answer kept for reuse. Always scoped to one project (or the system
 * scope): a cache hit is instant and costs nothing, which would tell one
 * project what another one researched.
 */
export const providerResponseCache = pgTable(
  "provider_response_cache",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    cacheKey: text("cache_key").notNull(),
    provider: text("provider").notNull(),
    endpoint: text("endpoint").notNull(),
    feature: text("feature").notNull(),
    params: jsonb("params").$type<unknown>().notNull(),
    /** The provider's response, so a parser fix applies to cached rows too. */
    payload: jsonb("payload").$type<unknown>().notNull(),
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }).references(
      () => providerCostEntries.id,
      { onDelete: "set null" },
    ),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    scopeKeyUnique: unique("provider_response_cache_scope_key_unique")
      .on(table.projectId, table.cacheKey)
      .nullsNotDistinct(),
    expiresIdx: index("provider_response_cache_expires_idx").on(
      table.expiresAt,
    ),
  }),
);

// ---------------------------------------------------------------------------
// Spend limits (RANKH-43): instance settings, project limits, reservations,
// stored skip reasons and the per-project visibility of shared rankings.
// ---------------------------------------------------------------------------

/**
 * The instance settings store. One typed registry of keys
 * (`shared/utils/instance-settings.ts`) validates every value; a missing row
 * means the registry's default. No secrets in here.
 */
export const instanceSettings = pgTable("instance_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: text("updated_by").references(() => user.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A project's own monthly limit. No row: the instance default applies. A row
 * with a value: that limit. A row with null: explicitly unlimited.
 */
export const projectSpendLimits = pgTable("project_spend_limits", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  monthlyUsd: numeric("monthly_usd", {
    precision: 12,
    scale: 2,
    mode: "number",
  }),
  updatedBy: text("updated_by").references(() => user.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Money held for a request that has not finished. `reserved_usd` is the paying
 * project's worst-case charge (counts against project limits),
 * `reserved_actual_usd` the worst-case provider cost (counts against the
 * instance limits). An `open` reservation older than `expires_at` is ignored
 * by every sum and swept by `daily-maintenance`.
 */
export const spendReservations = pgTable(
  "spend_reservations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /**
     * The project's owner when the request started. No foreign key: the money
     * stays counted for that account whatever happens to the project.
     */
    ownerId: text("owner_id"),
    feature: text("feature").notNull(),
    class: text("class").$type<"scheduled" | "adhoc">().notNull(),
    reservedUsd: numeric("reserved_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    reservedActualUsd: numeric("reserved_actual_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    state: text("state")
      .$type<"open" | "settled" | "released" | "expired">()
      .notNull()
      .default("open"),
    settledUsd: numeric("settled_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }),
    settledActualUsd: numeric("settled_actual_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }).references(
      () => providerCostEntries.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => ({
    openProjectIdx: index("spend_reservations_open_project_idx")
      .on(table.projectId)
      .where(sql`${table.state} = 'open'`),
    openOwnerIdx: index("spend_reservations_open_owner_idx")
      .on(table.ownerId)
      .where(sql`${table.state} = 'open'`),
    openExpiresIdx: index("spend_reservations_open_expires_idx")
      .on(table.expiresAt)
      .where(sql`${table.state} = 'open'`),
  }),
);

/**
 * Why work did not run: one row per project, feature, scope and period, counted
 * up on every skipped run. `units` is what the latest run skipped, not a
 * running total.
 */
export const spendSkips = pgTable(
  "spend_skips",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    feature: text("feature").notNull(),
    scope: text("scope").notNull(),
    periodStart: date("period_start").notNull(),
    units: integer("units").notNull(),
    occurrences: integer("occurrences").notNull().default(1),
    firstAt: timestamp("first_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    uniquePeriod: unique("spend_skips_project_feature_scope_period_unique")
      .on(table.projectId, table.feature, table.scope, table.periodStart)
      .nullsNotDistinct(),
  }),
);

/**
 * A unit's result that a project does not see for a day, because the project
 * was over its limit when the task was posted. No row means visible. Every
 * project-scoped read of `serp_measurements` and `serp_rankings` filters on it.
 */
export const serpDayWithheld = pgTable(
  "serp_day_withheld",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pk: primaryKey({
      columns: [table.projectId, table.serpKeywordId, table.date],
    }),
    unitDateIdx: index("serp_day_withheld_unit_date_idx").on(
      table.serpKeywordId,
      table.date,
    ),
  }),
);

/**
 * What a project keeps of researched keywords (RANKH-49): volume, CPC,
 * competition, difficulty and intent per project, keyword and market. Written
 * only for keywords the project keeps (saved, tracked from research,
 * refreshed); research results themselves live in the provider cache. Read by
 * the saved list (RANKH-50) and the tracked list's difficulty column
 * (RANKH-48). Never shared between projects: one project's paid numbers must
 * not reach another.
 */
export const projectKeywordMetrics = pgTable(
  "project_keyword_metrics",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    normalizedKeyword: text("normalized_keyword").notNull(),
    // A country, region or city. Volume, CPC and competition are local to it.
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    volume: integer("volume"),
    cpc: real("cpc"),
    competition: real("competition"),
    difficulty: smallint("difficulty"),
    intent: text("intent"),
    intentSource: text("intent_source"), // provider
    monthlySearches: jsonb("monthly_searches"), // [{ year, month, searchVolume }]
    // Where difficulty and intent come from when location_code is a city.
    nationalLocationCode: integer("national_location_code"),
    clickstream: boolean("clickstream").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pk: primaryKey({
      name: "project_keyword_metrics_pk",
      columns: [
        table.projectId,
        table.normalizedKeyword,
        table.locationCode,
        table.languageCode,
      ],
    }),
  }),
);

/**
 * History of paid research searches of a project (RANKH-49, shared with the
 * later research tasks through `kind`). The newest 20 per project and kind are
 * kept; repeating a search updates its row.
 */
export const researchSearches = pgTable(
  "research_searches",
  {
    ...idColumns("research_searches"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull(), // keyword_ideas | domain | ...
    params: jsonb("params").notNull(),
    paramsHash: text("params_hash").notNull(),
    // What the list shows, for example "example.com/blog/ · Ordner · Germany".
    label: text("label").notNull().default(""),
    resultRows: integer("result_rows").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    paramsUnique: uniqueIndex(
      "research_searches_project_kind_params_unique",
    ).on(table.projectId, table.kind, table.paramsHash),
    recentIdx: index("research_searches_project_kind_run_idx").on(
      table.projectId,
      table.kind,
      table.lastRunAt.desc(),
    ),
  }),
);

/**
 * The stored provider answers a research search uses (RANKH-49b). An expired
 * answer is kept while a row here refers to it; removing the search drops its
 * rows and the daily maintenance then drops the answer.
 */
export const researchSearchAnswers = pgTable(
  "research_search_answers",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    searchId: integer("search_id")
      .notNull()
      .references(() => researchSearches.id, { onDelete: "cascade" }),
    cacheId: bigint("cache_id", { mode: "number" })
      .notNull()
      .references(() => providerResponseCache.id, { onDelete: "cascade" }),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    searchCacheUnique: uniqueIndex(
      "research_search_answers_search_cache_unique",
    ).on(table.searchId, table.cacheId),
    cacheIdx: index("research_search_answers_cache_idx").on(table.cacheId),
  }),
);

/**
 * The one tag set of a project (RANKH-47), shared by tracked and saved
 * keywords. `normalized_name` (trimmed, lower case) keeps "Brand" and "brand"
 * apart no more. Renaming or recolouring keeps every link.
 */
export const keywordTags = pgTable(
  "keyword_tags",
  {
    ...idColumns("keyword_tags"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    // 1 to 8, mapped to design tokens in one place.
    color: smallint("color").notNull().default(1),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex("keyword_tags_project_name_unique").on(
      table.projectId,
      table.normalizedName,
    ),
  }),
);

/**
 * A keyword the project keeps without tracking it (RANKH-50). Metrics are not
 * copied onto the row: the list joins `project_keyword_metrics` by project,
 * keyword and market. The same keyword in two markets is two rows.
 */
export const savedKeywords = pgTable(
  "saved_keywords",
  {
    ...idColumns("saved_keywords"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // As entered, trimmed.
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    source: text("source").notNull(), // research | import | manual | domain
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => ({
    marketUnique: uniqueIndex(
      "saved_keywords_project_keyword_market_unique",
    ).on(
      table.projectId,
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
    ),
    recentIdx: index("saved_keywords_project_created_idx").on(
      table.projectId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
  }),
);

export const savedKeywordTags = pgTable(
  "saved_keyword_tags",
  {
    savedKeywordId: bigint("saved_keyword_id", { mode: "number" })
      .notNull()
      .references(() => savedKeywords.id, { onDelete: "cascade" }),
    tagId: bigint("tag_id", { mode: "number" })
      .notNull()
      .references(() => keywordTags.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({
      name: "saved_keyword_tags_pk",
      columns: [table.savedKeywordId, table.tagId],
    }),
    tagIdx: index("saved_keyword_tags_tag_idx").on(table.tagId),
  }),
);

/** One batch of a metric refresh: a market and up to 700 keywords. */
export type KeywordMetricsRefreshBatch = {
  locationCode: number;
  languageCode: string;
  nationalLocationCode: number;
  coverage: "full" | "basic";
  isLocal: boolean;
  keywords: string[];
};

/**
 * A metric refresh of saved or tracked keywords (RANKH-50). The plan is stored
 * with the run, so a job that is delivered again continues where it stopped
 * and never sends a batch twice: `in_flight_batch` names the batch whose
 * provider call may already have been billed.
 */
export const keywordMetricsRefreshes = pgTable(
  "keyword_metrics_refreshes",
  {
    ...idColumns("keyword_metrics_refreshes"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    target: text("target").notNull(), // saved | tracked
    status: text("status").notNull().default("queued"), // queued | running | completed | failed
    // The ceiling the caller agreed to; null = none.
    maxCostUsd: doublePrecision("max_cost_usd"),
    batches: jsonb("batches").$type<KeywordMetricsRefreshBatch[]>().notNull(),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    skippedFresh: integer("skipped_fresh").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    nextBatch: integer("next_batch").notNull().default(0),
    inFlightBatch: integer("in_flight_batch"),
    // Which delivery of the job owns the run; an older one stops.
    workerToken: text("worker_token"),
    errorCode: text("error_code"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    openPerProject: uniqueIndex(
      "keyword_metrics_refreshes_one_open_per_project",
    )
      .on(table.projectId)
      .where(sql`${table.status} in ('queued', 'running')`),
    projectIdx: index("keyword_metrics_refreshes_project_idx").on(
      table.projectId,
      table.id,
    ),
  }),
);

/**
 * An on-demand result page preview of a keyword the project may not track
 * (RANKH-51). Its own object: no `serp_keywords` row, no `serp_task_log` row,
 * nothing in `serp_rankings` or `serp_measurements`. The stored row is also the
 * 12-hour cache of the same request.
 *
 * At most one `pending` preview per project and request key; the partial unique
 * index makes two parallel requests post once.
 */
export const serpPreviews = pgTable(
  "serp_previews",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("serp_previews_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source").$type<"ui" | "mcp">().notNull(),
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").$type<"desktop" | "mobile">().notNull(),
    /** 10 or 100. */
    depth: integer("depth").notNull(),
    readsRequested: integer("reads_requested").notNull(),
    readsOk: integer("reads_ok").notNull().default(0),
    readsFailed: integer("reads_failed").notNull().default(0),
    state: text("state")
      .$type<"pending" | "done" | "partial" | "failed">()
      .notNull()
      .default("pending"),
    /** The fused rows, the features and feature items of the first usable read. Set when the preview closes. */
    result: jsonb("result"),
    expectedUsd: numeric("expected_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    /** What the posted reads cost, as the provider reported it. Instance data: never shown to an owner. */
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    /** What the project was charged for the posted reads: the figure an owner may see. */
    chargedUsd: numeric("charged_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    /** Why a failed preview failed without a result (`not_posted`, `start_failed`, `no_reads`); null otherwise. */
    failureReason: text("failure_reason"),
    spendReservationId: bigint("spend_reservation_id", {
      mode: "number",
    }).references(() => spendReservations.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Completion plus the feature's cache lifetime. Null while pending. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => ({
    pendingKeyUnique: uniqueIndex("serp_previews_pending_key_unique")
      .on(
        table.projectId,
        table.normalizedKeyword,
        table.locationCode,
        table.languageCode,
        table.device,
        table.depth,
      )
      .where(sql`${table.state} = 'pending'`),
    projectCreatedIdx: index("serp_previews_project_created_idx").on(
      table.projectId,
      sql`${table.createdAt} DESC`,
    ),
    createdIdx: index("serp_previews_created_idx").on(table.createdAt),
    reservationIdx: index("serp_previews_spend_reservation_idx").on(
      table.spendReservationId,
    ),
  }),
);

/**
 * One provider task of a preview. `provider_task_id` is null for a slot the
 * provider accepted without an id (recorded as `failed`).
 */
export const serpPreviewReads = pgTable(
  "serp_preview_reads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    previewId: bigint("preview_id", { mode: "number" })
      .notNull()
      .references(() => serpPreviews.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    providerTaskId: text("provider_task_id"),
    state: text("state")
      .$type<"posted" | "ok" | "partial" | "empty" | "failed" | "abandoned">()
      .notNull()
      .default("posted"),
    items: jsonb("items"),
    features: jsonb("features"),
    featureItems: jsonb("feature_items"),
    depthFetched: integer("depth_fetched"),
    /** The provider's own status code when it refused this task; null otherwise. */
    statusCode: integer("status_code"),
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
  },
  (table) => ({
    providerTaskUnique: uniqueIndex(
      "serp_preview_reads_provider_task_unique",
    ).on(table.providerTaskId),
    previewSeqUnique: uniqueIndex("serp_preview_reads_preview_seq_unique").on(
      table.previewId,
      table.seq,
    ),
    postedIdx: index("serp_preview_reads_posted_idx")
      .on(table.postedAt)
      .where(sql`${table.state} = 'posted'`),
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

/**
 * One row per project and UTC day with the backlink figures of the project's
 * own domain (RANKH-54). `scheduled` and `manual` rows are measured for all
 * links (the spam switch off) and the scope `subdomains`, so the archive does
 * not depend on a display setting; a `provider_history` row is the provider's
 * monthly point on the provider's own date, and the provider does not say
 * whether it includes subdomains. Plain table: at most one row a day, kept for
 * good (no retention).
 */
export const backlinkSnapshots = pgTable(
  "backlink_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    // scheduled | manual | provider_history
    source: text("source").notNull(),
    backlinks: bigint("backlinks", { mode: "number" }),
    referringDomains: bigint("referring_domains", { mode: "number" }),
    referringPages: bigint("referring_pages", { mode: "number" }),
    rank: integer("rank"),
    backlinksSpamScore: integer("backlinks_spam_score"),
    targetSpamScore: integer("target_spam_score"),
    brokenBacklinks: bigint("broken_backlinks", { mode: "number" }),
    brokenPages: bigint("broken_pages", { mode: "number" }),
    newBacklinks: bigint("new_backlinks", { mode: "number" }),
    lostBacklinks: bigint("lost_backlinks", { mode: "number" }),
    newReferringDomains: bigint("new_referring_domains", { mode: "number" }),
    lostReferringDomains: bigint("lost_referring_domains", { mode: "number" }),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }).references(
      () => providerCostEntries.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectDayUnique: uniqueIndex("backlink_snapshots_project_day_unique").on(
      table.projectId,
      table.day,
    ),
  }),
);

/**
 * One row per project and UTC day for the archive cron (RANKH-54). Inserted
 * before the paid request is sent, so a retry of the same job, a stalled job
 * that runs again or a second cron run finds it and sends nothing: the
 * request may have been billed even when its job did not finish. A run that
 * is known to have cost nothing (a skip, a refused request) ends in a
 * `skipped_*` state that the next run of the day may replace. The states
 * `started`, `done` and `failed` count as a paid attempt: the due rule waits
 * a full interval after them.
 */
export const backlinkArchiveRuns = pgTable(
  "backlink_archive_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    // started | done | failed | skipped_disabled | skipped_spend | skipped_not_activated | skipped_provider
    state: text("state").notNull(),
    // A public reason code of the outcome, for example `spend_limit_reached`.
    code: text("code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectDayUnique: uniqueIndex(
      "backlink_archive_runs_project_day_unique",
    ).on(table.projectId, table.day),
  }),
);

/**
 * One reading of one domain: the own one, or a competitor's (RANKH-88, 89).
 * `source` `watch` rows are the history of the own domain; a day has at most
 * one, which is what keeps the cron from paying twice.
 */
export const domainMetrics = pgTable(
  "domain_metrics",
  {
    ...idColumns("domain_metrics"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    day: date("day").notNull(),
    source: text("source", { enum: ["compare", "watch"] }).notNull(),
    /** `started` claims the day before anything is paid for. */
    state: text("state", { enum: ["started", "done", "failed"] }).notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    estimatedTraffic: integer("estimated_traffic"),
    organicKeywords: integer("organic_keywords"),
    rank: integer("rank"),
    referringDomains: integer("referring_domains"),
    backlinks: bigint("backlinks", { mode: "number" }),
    spamScore: integer("spam_score"),
    lostLinks: jsonb("lost_links").$type<WatchedLink[]>(),
    spamLinks: jsonb("spam_links").$type<WatchedLink[]>(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    readingUnique: uniqueIndex("domain_metrics_reading_unique").on(
      table.projectId,
      table.domain,
      table.day,
      table.source,
    ),
  }),
);

/** The projects whose own domain is read on a schedule; absent means off. */
export const domainWatches = pgTable("domain_watches", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  interval: text("interval", { enum: ["off", "weekly", "monthly"] }).notNull(),
  ...timestamps,
});

/* ── KI-Sichtbarkeit (RANKH-110, ADR-015) ─────────────────────────────── */

export const aiVisibilitySettings = pgTable("ai_visibility_settings", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  locationCode: integer("location_code").notNull(),
  languageCode: text("language_code").notNull(),
  brandName: text("brand_name").notNull(),
  brandVariants: text("brand_variants").array().notNull().default([]),
  costConfirmedAt: timestamp("cost_confirmed_at", { withTimezone: true }),
  /** The user who confirmed the cost. No foreign key: the fact outlives the account. */
  costConfirmedBy: text("cost_confirmed_by"),
  /**
   * The AI searches that confirmation named. Only these are asked, and paid,
   * however many the instance switches on later (RANKH-129).
   */
  costConfirmedEngines: text("cost_confirmed_engines")
    .array()
    .notNull()
    .default([]),
  ...timestamps,
});

export const aiVisibilityQuestions = pgTable(
  "ai_visibility_questions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("ai_visibility_questions_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    state: text("state")
      .$type<"active" | "paused">()
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (table) => ({
    projectIdx: index("ai_visibility_questions_project_idx").on(
      table.projectId,
    ),
  }),
);

/** The text of a question over time; the newest version is the current one. */
export const aiVisibilityQuestionVersions = pgTable(
  "ai_visibility_question_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    questionId: bigint("question_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityQuestions.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    questionIdx: index("ai_visibility_question_versions_question_idx").on(
      table.questionId,
    ),
    projectIdx: index("ai_visibility_question_versions_project_idx").on(
      table.projectId,
    ),
  }),
);

/** At most one run per project and UTC ISO week: the idempotency key of the paid work. */
export const aiVisibilityRuns = pgTable(
  "ai_visibility_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("ai_visibility_runs_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Monday of the week, `YYYY-MM-DD`. */
    periodStart: date("period_start").notNull(),
    trigger: text("trigger").$type<"weekly" | "initial">().notNull(),
    state: text("state")
      .$type<"running" | "done" | "skipped">()
      .notNull()
      .default("running"),
    skipReason: text("skip_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => ({
    projectPeriodUnique: uniqueIndex(
      "ai_visibility_runs_project_period_unique",
    ).on(table.projectId, table.periodStart),
    runningIdx: index("ai_visibility_runs_running_idx")
      .on(table.createdAt)
      .where(sql`${table.state} = 'running'`),
  }),
);

export const aiVisibilityResults = pgTable(
  "ai_visibility_results",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityRuns.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    questionVersionId: bigint("question_version_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityQuestionVersions.id, {
        onDelete: "cascade",
      }),
    engine: text("engine").notNull(),
    state: text("state")
      .$type<"pending" | "done" | "no_answer" | "failed">()
      .notNull()
      .default("pending"),
    /** Null unless the state is `done`: no answer or a failure is never "not mentioned". */
    mentioned: boolean("mentioned"),
    linked: boolean("linked"),
    /** Plain text, sanitized. Foreign content: never rendered as HTML. */
    answerText: text("answer_text"),
    sources:
      jsonb("sources").$type<
        { url: string; title: string; domain: string }[]
      >(),
    failureCode: text("failure_code"),
    providerTaskId: text("provider_task_id"),
    /** Echoed by the provider; names this row when the post answer was lost. */
    tag: text("tag").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8, mode: "number" }),
  },
  (table) => ({
    runVersionEngineUnique: uniqueIndex(
      "ai_visibility_results_run_version_engine_unique",
    ).on(table.runId, table.questionVersionId, table.engine),
    providerTaskUnique: uniqueIndex(
      "ai_visibility_results_provider_task_unique",
    ).on(table.providerTaskId),
    projectIdx: index("ai_visibility_results_project_idx").on(table.projectId),
    versionIdx: index("ai_visibility_results_version_idx").on(
      table.questionVersionId,
    ),
    pendingIdx: index("ai_visibility_results_pending_idx")
      .on(table.postedAt)
      .where(sql`${table.state} = 'pending'`),
  }),
);

/** What the owner ticked off by hand about the start page (RANKH-90). */
export const projectChecklists = pgTable("project_checklists", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  checked: jsonb("checked").$type<string[]>().notNull(),
  ...timestamps,
});

// Seitenvergleich: one analysis of a tracked keyword's own page against one or
// two other pages. Append-only snapshots; rows change only while the run is in
// progress (migration 0100). The partial unique index is the one-running guard.
export const pageComparisons = pgTable(
  "page_comparisons",
  {
    ...idColumns("page_comparisons"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    trackedKeywordId: bigint("tracked_keyword_id", { mode: "number" })
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    device: text("device").$type<SerpKeywordDevice>().notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    status: text("status")
      .$type<PageComparisonStatus>()
      .notNull()
      .default("running"),
    serpDate: date("serp_date"),
    serpContext: jsonb("serp_context").$type<ComparisonSerpContext>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    keywordCreatedIdx: index("page_comparisons_keyword_created_idx").on(
      table.trackedKeywordId,
      table.createdAt.desc(),
    ),
    projectCreatedIdx: index("page_comparisons_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    oneRunning: uniqueIndex("page_comparisons_one_running")
      .on(table.trackedKeywordId)
      .where(sql`${table.status} = 'running'`),
  }),
);

/** One page of a comparison: slot 0 is the own page, slots 1 and 2 the rivals. */
export const pageComparisonPages = pgTable(
  "page_comparison_pages",
  {
    ...idColumns("page_comparison_pages"),
    comparisonId: bigint("comparison_id", { mode: "number" })
      .notNull()
      .references(() => pageComparisons.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    slot: smallint("slot").$type<0 | 1 | 2>().notNull(),
    role: text("role").$type<ComparisonPageRole>().notNull(),
    url: text("url").notNull(),
    finalUrl: text("final_url"),
    domain: text("domain").notNull(),
    status: text("status")
      .$type<ComparisonPageStatus>()
      .notNull()
      .default("queued"),
    statusReason: text("status_reason").$type<ComparisonPageReason>(),
    httpStatus: smallint("http_status"),
    rendered: boolean("rendered").notNull().default(false),
    rank: integer("rank"),
    serp: jsonb("serp").$type<ComparisonSerpPage>(),
    signals: jsonb("signals").$type<PageComparisonSignals>(),
    lighthouse: jsonb("lighthouse").$type<ComparisonLighthouse>(),
    lighthouseRunsDone: smallint("lighthouse_runs_done").notNull().default(0),
    score: jsonb("score").$type<PageComparisonScore>(),
    scoreTotal: smallint("score_total"),
    extractionVersion: integer("extraction_version").notNull(),
    scoreVersion: integer("score_version").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    comparisonSlotUnique: uniqueIndex(
      "page_comparison_pages_comparison_slot_unique",
    ).on(table.comparisonId, table.slot),
    projectIdx: index("page_comparison_pages_project_idx").on(table.projectId),
  }),
);

/** Paid backlink reads of a compared page; appended, a refresh adds a row. */
export const pageComparisonBacklinkReads = pgTable(
  "page_comparison_backlink_reads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pageId: bigint("page_id", { mode: "number" })
      .notNull()
      .references(() => pageComparisonPages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    found: boolean("found").notNull(),
    backlinks: integer("backlinks"),
    referringDomains: integer("referring_domains"),
    referringPages: integer("referring_pages"),
    rank: integer("rank"),
    backlinksSpamScore: integer("backlinks_spam_score"),
    cached: boolean("cached").notNull().default(false),
    costUsd: numeric("cost_usd", { precision: 12, scale: 8 }),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }),
  },
  (table) => ({
    pageFetchedIdx: index("page_comparison_backlink_reads_page_fetched_idx").on(
      table.pageId,
      table.fetchedAt.desc(),
    ),
  }),
);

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
 * What one account may use across all projects it owns. No row, or a null
 * value, means unlimited.
 */
export const accountQuotas = pgTable(
  "account_quotas",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    weeklyMeasurements: integer("weekly_measurements"),
    monthlySpendUsd: numeric("monthly_spend_usd", {
      precision: 12,
      scale: 2,
      mode: "number",
    }),
    /** Organic positions per rank check (RANKH-106); null: the instance value. */
    serpDepth: integer("serp_depth"),
    updatedBy: text("updated_by").references(() => user.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    weeklyMeasurementsCheck: check(
      "account_quotas_weekly_measurements_check",
      sql`${table.weeklyMeasurements} >= 0`,
    ),
    serpDepthCheck: check(
      "account_quotas_serp_depth_check",
      sql`${table.serpDepth} BETWEEN 10 AND 100 AND ${table.serpDepth} % 10 = 0`,
    ),
  }),
);

/**
 * An invitation to create an account (ADR-014). `claimedAt` is the lease of a
 * running sign-up and the fence against one that took too long.
 */
export const accountInvitations = pgTable(
  "account_invitations",
  {
    ...idColumns("account_invitations"),
    tokenSha256: text("token_sha256")
      .notNull()
      .unique("account_invitations_token_sha256_unique"),
    note: text("note").notNull(),
    weeklyMeasurements: integer("weekly_measurements").notNull().default(70),
    monthlySpendUsd: numeric("monthly_spend_usd", {
      precision: 12,
      scale: 2,
      mode: "number",
    })
      .notNull()
      .default(1),
    /** Copied to the account on sign-up; null (older invitations): the instance value. */
    serpDepth: integer("serp_depth"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: text("used_by").references(() => user.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    weeklyMeasurementsCheck: check(
      "account_invitations_weekly_measurements_check",
      sql`${table.weeklyMeasurements} >= 0`,
    ),
    monthlySpendCheck: check(
      "account_invitations_monthly_spend_usd_check",
      sql`${table.monthlySpendUsd} >= 0`,
    ),
    serpDepthCheck: check(
      "account_invitations_serp_depth_check",
      sql`${table.serpDepth} BETWEEN 10 AND 100 AND ${table.serpDepth} % 10 = 0`,
    ),
  }),
);
