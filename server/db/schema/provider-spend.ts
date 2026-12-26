import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  bigserial,
  jsonb,
  uniqueIndex,
  date,
  index,
  primaryKey,
  serial,
  numeric,
  type AnyPgColumn,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth-users";
import { projects } from "./projects-teams";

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
