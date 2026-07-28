import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  sitemapFetchEvents,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";

/**
 * New repository (sub-project 5, workers-onto-service-layer): backs
 * server/api/projects/[cuid]/sitemaps.get.ts. Neither `sitemap_fetch_events`
 * nor `sitemap_url_membership_events` had an owning repository before this
 * sub-project.
 */

export type SitemapFetchEventRow = typeof sitemapFetchEvents.$inferSelect;
export type SitemapUrlMembershipEventRow =
  typeof sitemapUrlMembershipEvents.$inferSelect;

/**
 * Every `sitemap_fetch_events` row for a project, newest `capturedAt` first.
 * Moved verbatim from the identical `db.select().from(sitemapFetchEvents)
 * .where(eq(sitemapFetchEvents.projectId, project.id)).orderBy(desc(
 * sitemapFetchEvents.capturedAt))` call.
 */
export async function findFetchEventsByProjectId(
  projectId: number,
): Promise<SitemapFetchEventRow[]> {
  return db
    .select()
    .from(sitemapFetchEvents)
    .where(eq(sitemapFetchEvents.projectId, projectId))
    .orderBy(desc(sitemapFetchEvents.capturedAt))
    .execute();
}

/**
 * `sitemap_url_membership_events` rows for a project restricted to a set of
 * sitemap ids, newest `capturedAt` first. Moved verbatim from the identical
 * `db.select().from(sitemapUrlMembershipEvents).where(and(eq(
 * sitemapUrlMembershipEvents.projectId, project.id), inArray(
 * sitemapUrlMembershipEvents.sitemapId, sitemapIds))).orderBy(desc(
 * sitemapUrlMembershipEvents.capturedAt))` call. Returns `[]` without
 * querying when `sitemapIds` is empty, matching the original's short-circuit
 * (the original never actually calls this with an empty array today, since
 * it's only reached inside the `typedFetchRows.length > 0` branch — this
 * guard just keeps the repository safe on its own terms).
 */
export async function findMembershipEventsByProjectAndSitemapIds(
  projectId: number,
  sitemapIds: string[],
): Promise<SitemapUrlMembershipEventRow[]> {
  if (sitemapIds.length === 0) return [];

  return db
    .select()
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, projectId),
        inArray(sitemapUrlMembershipEvents.sitemapId, sitemapIds),
      ),
    )
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .execute();
}
