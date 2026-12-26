import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  jsonb,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";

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

/** What the owner ticked off by hand about the start page (RANKH-90). */
export const projectChecklists = pgTable("project_checklists", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  checked: jsonb("checked").$type<string[]>().notNull(),
  ...timestamps,
});
