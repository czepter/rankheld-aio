import {
  pgTable,
  text,
  timestamp,
  integer,
  bigint,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { trackedKeywords, trackedKeywordGroups } from "./serp";
import type {
  ShareLocale,
  SharePeriodDays,
  ShareView,
  ShareArea,
} from "../../../shared/types/share";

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
