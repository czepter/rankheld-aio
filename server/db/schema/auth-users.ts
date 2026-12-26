import {
  pgTable,
  text,
  boolean,
  timestamp,
  varchar,
  integer,
  jsonb,
  index,
  check,
  primaryKey,
  numeric,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns } from "./_helpers";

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
