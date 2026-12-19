import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingLinkCountsDaily } from "#server/db/schema.postgres";

import { chunkForInsert, escapeLike } from "./bing-insert-chunks";
import { latestOkDay } from "./bing-sync-run.repo";

export type BingLinkCountRow = typeof bingLinkCountsDaily.$inferSelect;
export type NewBingLinkCount = typeof bingLinkCountsDaily.$inferInsert;

const PARAMETERS_PER_ROW = 6;

/**
 * Stores one day's link counts as that day's snapshot: URLs Bing no longer
 * lists are removed, and an empty list leaves the day empty.
 */
export async function replaceSnapshot(
  siteId: number,
  capturedOn: string,
  rows: readonly Omit<NewBingLinkCount, "projectBingSiteId" | "capturedOn">[],
): Promise<void> {
  const full = rows.map((row) => ({
    ...row,
    projectBingSiteId: siteId,
    capturedOn,
  }));
  await db.transaction(async (tx) => {
    await tx
      .delete(bingLinkCountsDaily)
      .where(
        and(
          eq(bingLinkCountsDaily.projectBingSiteId, siteId),
          eq(bingLinkCountsDaily.capturedOn, capturedOn),
        ),
      );
    for (const chunk of chunkForInsert(full, PARAMETERS_PER_ROW)) {
      await tx
        .insert(bingLinkCountsDaily)
        .values(chunk)
        .onConflictDoNothing()
        .execute();
    }
  });
}

/**
 * The day of the current snapshot: the newer of the last day with rows and the
 * last successful links run, so an empty answer counts as the newest snapshot.
 */
export async function latestCapturedOn(siteId: number): Promise<string | null> {
  const [row] = await db
    .select({
      day: sql<string | null>`max(${bingLinkCountsDaily.capturedOn})::text`,
    })
    .from(bingLinkCountsDaily)
    .where(eq(bingLinkCountsDaily.projectBingSiteId, siteId));
  const runDay = await latestOkDay(siteId, "links");
  const rowDay = row?.day ?? null;
  return rowDay && runDay ? (rowDay > runDay ? rowDay : runDay) : (rowDay ?? runDay);
}

/** The newest snapshot by link count, paged, optionally filtered by URL text. */
export async function latestSnapshot(
  siteId: number,
  options: { limit: number; offset: number; search?: string },
): Promise<{
  capturedOn: string | null;
  rows: BingLinkCountRow[];
  total: number;
}> {
  const capturedOn = await latestCapturedOn(siteId);
  if (!capturedOn) return { capturedOn: null, rows: [], total: 0 };

  const where = and(
    eq(bingLinkCountsDaily.projectBingSiteId, siteId),
    eq(bingLinkCountsDaily.capturedOn, capturedOn),
    options.search
      ? sql`${bingLinkCountsDaily.pageUrl} ilike ${`%${escapeLike(options.search)}%`}`
      : undefined,
  );
  const rows = await db
    .select()
    .from(bingLinkCountsDaily)
    .where(where)
    .orderBy(
      desc(bingLinkCountsDaily.linkCount),
      asc(bingLinkCountsDaily.pageUrl),
    )
    .limit(options.limit)
    .offset(options.offset);
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(bingLinkCountsDaily)
    .where(where);
  return { capturedOn, rows, total: count?.total ?? 0 };
}

/** Total inbound links per snapshot day. */
export async function totalsSeries(
  siteId: number,
  from: string,
  to: string,
): Promise<{ capturedOn: string; total: number; pages: number }[]> {
  return db
    .select({
      capturedOn: sql<string>`${bingLinkCountsDaily.capturedOn}::text`,
      total: sql<number>`coalesce(sum(${bingLinkCountsDaily.linkCount}), 0)::int`,
      pages: sql<number>`count(*)::int`,
    })
    .from(bingLinkCountsDaily)
    .where(
      and(
        eq(bingLinkCountsDaily.projectBingSiteId, siteId),
        gte(bingLinkCountsDaily.capturedOn, from),
        lte(bingLinkCountsDaily.capturedOn, to),
      ),
    )
    .groupBy(bingLinkCountsDaily.capturedOn)
    .orderBy(asc(bingLinkCountsDaily.capturedOn));
}

/** Sets `page_id` on rows that have none, like the weekly page rows. */
export async function linkPageIds(
  siteId: number,
  capturedOn: string,
): Promise<void> {
  await db.execute(sql`
    update bing_link_counts_daily as l
    set page_id = p.id
    from project_bing_sites as s, pages as p
    where s.id = ${siteId}
      and l.project_bing_site_id = s.id
      and l.captured_on = ${capturedOn}::date
      and l.page_id is null
      and p.project_id = s.project_id
      and (p.url = l.page_url or rtrim(p.url, '/') = rtrim(l.page_url, '/'))
  `);
}
