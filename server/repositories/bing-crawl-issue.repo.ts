import { and, asc, desc, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingCrawlIssueDaily } from "#server/db/schema.postgres";

import { chunkForInsert } from "./bing-insert-chunks";
import { latestOkDay } from "./bing-sync-run.repo";

export type BingCrawlIssueRow = typeof bingCrawlIssueDaily.$inferSelect;
export type NewBingCrawlIssue = typeof bingCrawlIssueDaily.$inferInsert;

const PARAMETERS_PER_ROW = 7;

/**
 * Stores one day's issue list as that day's snapshot: rows Bing no longer
 * reports are removed, and an empty list leaves the day empty. A re-run of the
 * same day replaces it; rows of earlier days stay as history.
 */
export async function replaceSnapshot(
  siteId: number,
  capturedOn: string,
  rows: readonly Omit<NewBingCrawlIssue, "projectBingSiteId" | "capturedOn">[],
): Promise<void> {
  const full = rows.map((row) => ({
    ...row,
    projectBingSiteId: siteId,
    capturedOn,
  }));
  await db.transaction(async (tx) => {
    await tx
      .delete(bingCrawlIssueDaily)
      .where(
        and(
          eq(bingCrawlIssueDaily.projectBingSiteId, siteId),
          eq(bingCrawlIssueDaily.capturedOn, capturedOn),
        ),
      );
    for (const chunk of chunkForInsert(full, PARAMETERS_PER_ROW)) {
      await tx
        .insert(bingCrawlIssueDaily)
        .values(chunk)
        .onConflictDoNothing()
        .execute();
    }
  });
}

/**
 * The day of the current snapshot: the newer of the last day with rows and the
 * last successful issues run, so an answer with no issues counts as the
 * newest snapshot.
 */
export async function latestCapturedOn(siteId: number): Promise<string | null> {
  const [row] = await db
    .select({
      day: sql<string | null>`max(${bingCrawlIssueDaily.capturedOn})::text`,
    })
    .from(bingCrawlIssueDaily)
    .where(eq(bingCrawlIssueDaily.projectBingSiteId, siteId));
  const runDay = await latestOkDay(siteId, "issues");
  const rowDay = row?.day ?? null;
  return rowDay && runDay ? (rowDay > runDay ? rowDay : runDay) : (rowDay ?? runDay);
}

/**
 * The newest snapshot, paged. `flag` keeps rows whose flag integer has that
 * bit set.
 */
export async function latestSnapshot(
  siteId: number,
  options: { limit: number; offset: number; flag?: number },
): Promise<{
  capturedOn: string | null;
  rows: BingCrawlIssueRow[];
  total: number;
}> {
  const capturedOn = await latestCapturedOn(siteId);
  if (!capturedOn) return { capturedOn: null, rows: [], total: 0 };

  const where = and(
    eq(bingCrawlIssueDaily.projectBingSiteId, siteId),
    eq(bingCrawlIssueDaily.capturedOn, capturedOn),
    options.flag
      ? sql`(${bingCrawlIssueDaily.issuesFlags} & ${options.flag}) <> 0`
      : undefined,
  );
  const rows = await db
    .select()
    .from(bingCrawlIssueDaily)
    .where(where)
    .orderBy(
      desc(sql`coalesce(${bingCrawlIssueDaily.inLinks}, 0)`),
      asc(bingCrawlIssueDaily.url),
    )
    .limit(options.limit)
    .offset(options.offset);
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(bingCrawlIssueDaily)
    .where(where);
  return { capturedOn, rows, total: count?.total ?? 0 };
}

/** Issue counts per HTTP code in the newest snapshot. */
export async function countsByCode(
  siteId: number,
): Promise<{ httpCode: number | null; count: number }[]> {
  const capturedOn = await latestCapturedOn(siteId);
  if (!capturedOn) return [];
  return db
    .select({
      httpCode: bingCrawlIssueDaily.httpCode,
      count: sql<number>`count(*)::int`,
    })
    .from(bingCrawlIssueDaily)
    .where(
      and(
        eq(bingCrawlIssueDaily.projectBingSiteId, siteId),
        eq(bingCrawlIssueDaily.capturedOn, capturedOn),
      ),
    )
    .groupBy(bingCrawlIssueDaily.httpCode)
    .orderBy(asc(bingCrawlIssueDaily.httpCode));
}

/** Issues per day, for the history line. */
export async function dailyCounts(
  siteId: number,
  limitDays: number,
): Promise<{ capturedOn: string; count: number }[]> {
  return db
    .select({
      capturedOn: sql<string>`${bingCrawlIssueDaily.capturedOn}::text`,
      count: sql<number>`count(*)::int`,
    })
    .from(bingCrawlIssueDaily)
    .where(eq(bingCrawlIssueDaily.projectBingSiteId, siteId))
    .groupBy(bingCrawlIssueDaily.capturedOn)
    .orderBy(desc(bingCrawlIssueDaily.capturedOn))
    .limit(limitDays);
}
