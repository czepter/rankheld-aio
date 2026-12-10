import { and, desc, eq, gte, ne } from "drizzle-orm";

import { db } from "#server/db";
import { gscSitemapEvents } from "#server/db/schema.postgres";

export type GscSitemapEventRow = typeof gscSitemapEvents.$inferSelect;
export type GscSitemapEventInsert = typeof gscSitemapEvents.$inferInsert;

/**
 * Path of the row that records a run in which Search Console listed no
 * sitemap at all. It makes "an empty listing" the newest listing instead of
 * leaving the previous one standing. It is never a sitemap.
 */
export const EMPTY_LISTING_PATH = "";

/** Records a run that found no sitemaps listed. */
export async function insertEmptyListing(
  projectId: number,
  gscPropertyId: number,
  capturedAt: Date,
): Promise<void> {
  await db.insert(gscSitemapEvents).values({
    projectId,
    gscPropertyId,
    capturedAt,
    path: EMPTY_LISTING_PATH,
  });
}

/** Appends one row per sitemap Search Console listed in this run. */
export async function insertMany(
  rows: readonly GscSitemapEventInsert[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(gscSitemapEvents).values([...rows]);
}

/**
 * Every row of a project since `since`, oldest first. The table is a
 * hypertable, so the read is always bounded below.
 */
export async function listSince(
  projectId: number,
  since: Date,
): Promise<GscSitemapEventRow[]> {
  return db
    .select()
    .from(gscSitemapEvents)
    .where(
      and(
        eq(gscSitemapEvents.projectId, projectId),
        gte(gscSitemapEvents.capturedAt, since),
        ne(gscSitemapEvents.path, EMPTY_LISTING_PATH),
      ),
    )
    .orderBy(gscSitemapEvents.path, gscSitemapEvents.capturedAt);
}

/**
 * The sitemaps of the project's newest listing since `since`: every row of
 * the latest run, which all carry one `capturedAt`. Older runs are left out,
 * so a sitemap Search Console no longer lists does not linger. A run that
 * listed nothing is returned as its single `EMPTY_LISTING_PATH` row.
 */
export async function listLatestListing(
  projectId: number,
  since: Date,
): Promise<GscSitemapEventRow[]> {
  const [newest] = await db
    .select({ capturedAt: gscSitemapEvents.capturedAt })
    .from(gscSitemapEvents)
    .where(
      and(
        eq(gscSitemapEvents.projectId, projectId),
        gte(gscSitemapEvents.capturedAt, since),
      ),
    )
    .orderBy(desc(gscSitemapEvents.capturedAt))
    .limit(1);
  if (!newest) return [];

  return db
    .select()
    .from(gscSitemapEvents)
    .where(
      and(
        eq(gscSitemapEvents.projectId, projectId),
        gte(gscSitemapEvents.capturedAt, newest.capturedAt),
      ),
    )
    .orderBy(gscSitemapEvents.path);
}
