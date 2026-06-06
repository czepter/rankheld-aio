import { createId } from "@paralleldrive/cuid2";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),

  role: text("role", { enum: ["user", "admin"] })
    .notNull()
    .default("user"),
  bannedAt: integer("banned_at", { mode: "timestamp_ms" }),
  locale: text("locale", { enum: ["de", "en"] }),

  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const userProperties = sqliteTable(
  "user_properties",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value", { mode: "json" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.key] }),
    userIdIdx: index("user_properties_user_id_idx").on(table.userId),
  }),
);

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", {
    mode: "timestamp_ms",
  }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", {
    mode: "timestamp_ms",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).$defaultFn(
    () => new Date(),
  ),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$defaultFn(
    () => new Date(),
  ),
});

export const workerTaskEvents = sqliteTable(
  "worker_task_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId())
      .unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    source: text("source").notNull(),
    eventType: text("event_type").notNull(),
    taskName: text("task_name").notNull(),
    queueName: text("queue_name"),
    jobId: text("job_id"),
    cronExpression: text("cron_expression"),
    triggeredBy: text("triggered_by"),
    projectId: integer("project_id"),
    projectGscPropertyId: integer("project_gsc_property_id"),
    pageId: integer("page_id"),
    status: text("status").notNull().default("pending"),
    durationMs: integer("duration_ms"),
    attempts: integer("attempts"),
    summary: text("summary", { mode: "json" }),
    errorMessage: text("error_message"),
  },
  (table) => ({
    createdAtIdx: index("worker_task_events_created_at_idx").on(
      table.createdAt,
    ),
    taskCreatedAtIdx: index("worker_task_events_task_created_at_idx").on(
      table.taskName,
      table.createdAt,
    ),
    statusCreatedAtIdx: index("worker_task_events_status_created_at_idx").on(
      table.status,
      table.createdAt,
    ),
  }),
);

// Keyword groups (SQLite mirror of schema.postgres.ts; hand-rolled id/cuid/
// timestamps because the pg-core idColumns/timestamps helpers are dialect-specific.
// projectId carries no FK — the projects table is not defined in this dialect.)
export const keywordGroups = sqliteTable(
  "keyword_groups",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId())
      .unique(),
    projectId: integer("project_id").notNull(),
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    projectNameUnique: uniqueIndex("keyword_groups_project_name_unique").on(
      table.projectId,
      table.name,
    ),
    projectIdx: index("keyword_groups_project_idx").on(table.projectId),
  }),
);

export const keywordGroupRules = sqliteTable(
  "keyword_group_rules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId())
      .unique(),
    groupId: integer("group_id")
      .notNull()
      .references(() => keywordGroups.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    groupModeTermUnique: uniqueIndex(
      "keyword_group_rules_group_mode_term_unique",
    ).on(table.groupId, table.mode, table.normalizedTerm),
    groupIdx: index("keyword_group_rules_group_idx").on(table.groupId),
  }),
);
