import {
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  uniqueIndex,
  date,
  index,
  check,
  numeric,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";
import type {
  AnalyticsProviderId,
  AnalyticsTokenProviderId,
} from "../../../shared/utils/analytics-sources";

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
