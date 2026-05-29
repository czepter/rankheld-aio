import {
  pgTable,
  text,
  boolean,
  timestamp,
  varchar,
  integer,
  jsonb,
  uniqueIndex,
  date,
  real,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { idColumns, timestamps } from "./helpers";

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

// Projects
export const projects = pgTable("projects", {
  ...idColumns,
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
  name: text("name").notNull(),
  rootUrl: text("root_url").notNull(),
  cwvDeviceProfile: text("cwv_device_profile").notNull().default("mobile"),
  cwvEnabled: boolean("cwv_enabled").notNull().default(true),
  renderingMode: text("rendering_mode").notNull().default("auto"),
  renderingDetectedAt: timestamp("rendering_detected_at"),
  ...timestamps,
});

// GSC OAuth connections (per-user)
export const gscConnections = pgTable("gsc_connections", {
  ...idColumns,
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
  googleAccountEmail: text("google_account_email").notNull(),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
  scopes: text("scopes").array().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  ...timestamps,
});

// GSC Properties attached to projects
export const projectGscProperties = pgTable(
  "project_gsc_properties",
  {
    ...idColumns,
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
    ...timestamps,
  },
  (table) => ({
    uq: uniqueIndex("project_gsc_properties_unique").on(
      table.projectId,
      table.propertyUrl,
    ),
  }),
);

// Durable sync job state (companion to BullMQ)
export const syncJobs = pgTable("sync_jobs", {
  ...idColumns,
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

// Relations
export const projectsRelations = relations(projects, ({ many, one }) => ({
  gscProperties: many(projectGscProperties),
  syncJobs: many(syncJobs),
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
  }),
);

export const gscDailyPage = pgTable(
  "gsc_daily_page",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    page: text("page").notNull(),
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
      table.page,
    ),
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
    page: text("page").notNull(),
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
      table.page,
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
    page: text("page").notNull(),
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
      table.page,
      table.country,
    ),
  }),
);

// Pages table (discovered URLs within a project)
export const pages = pgTable(
  "pages",
  {
    ...idColumns,
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    lastSeenDate: date("last_seen_date"),
    renderingMode: text("rendering_mode"),
    statusCode: integer("status_code"),
    lastStatusCheckAt: timestamp("last_status_check_at"),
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

// Page state events hypertable (append-only time-series)
export const pageStateEvents = pgTable("page_state_events", {
  pageId: integer("page_id")
    .notNull()
    .references(() => pages.id, { onDelete: "cascade" }),
  timestamp: timestamp("timestamp", { withTimezone: true })
    .notNull()
    .defaultNow(),
  eventType: text("event_type").notNull(),
  metadata: jsonb("metadata"),
});

// Relations for pages
export const pagesRelations = relations(pages, ({ one, many }) => ({
  project: one(projects, {
    fields: [pages.projectId],
    references: [projects.id],
  }),
  stateEvents: many(pageStateEvents),
  cwvRuns: many(cwvRuns),
}));

export const pageStateEventsRelations = relations(
  pageStateEvents,
  ({ one }) => ({
    page: one(pages, {
      fields: [pageStateEvents.pageId],
      references: [pages.id],
    }),
  }),
);

// CWV (Core Web Vitals) runs hypertable (append-only time-series)
export const cwvRuns = pgTable(
  "cwv_runs",
  {
    ...idColumns,
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    timestamp: timestamp("timestamp", { withTimezone: true })
      .notNull()
      .defaultNow(),
    runType: text("run_type").notNull(), // 'scheduled' | 'on-discovery'
    metrics: jsonb("metrics"), // Lighthouse results (LCP, FID, CLS, INP, TTFB, FCP, SI)
    performanceScore: integer("performance_score"), // 0-100
    accessibilityScore: integer("accessibility_score"), // 0-100
    bestPracticesScore: integer("best_practices_score"), // 0-100
    seoScore: integer("seo_score"), // 0-100
    pwaScore: integer("pwa_score"), // 0-100
    reportUrl: text("report_url"), // Browserless report storage URL
    ...timestamps,
  },
  (table) => ({
    projectTimestampIdx: index("cwv_runs_project_timestamp_idx").on(
      table.projectId,
      table.timestamp.desc(),
    ),
    pageTimestampIdx: index("cwv_runs_page_timestamp_idx").on(
      table.pageId,
      table.timestamp.desc(),
    ),
    runTypeTimestampIdx: index("cwv_runs_run_type_timestamp_idx").on(
      table.runType,
      table.timestamp.desc(),
    ),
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
