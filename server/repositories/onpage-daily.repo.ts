import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";

import { db } from "#server/db";
import { onpageDaily } from "#server/db/schema.postgres";

export type OnpageDailyRow = typeof onpageDaily.$inferSelect;
export type OnpageDailyInsert = typeof onpageDaily.$inferInsert;

/**
 * Upsert on `(project_id, valid_for_date)` so re-running the rollup for a day
 * corrects that day rather than duplicating it — the cron is expected to be
 * re-run after a late crawl, and a retry must never double a row.
 */
export async function upsertDay(row: OnpageDailyInsert): Promise<void> {
  await db
    .insert(onpageDaily)
    .values(row)
    .onConflictDoUpdate({
      target: [onpageDaily.projectId, onpageDaily.validForDate],
      set: {
        calculatedAt: new Date(),
        pagesLive: row.pagesLive ?? 0,
        pagesPending: row.pagesPending ?? 0,
        pagesUnreachable: row.pagesUnreachable ?? 0,
        http2xx: row.http2xx ?? 0,
        http3xx: row.http3xx ?? 0,
        http4xx: row.http4xx ?? 0,
        http5xx: row.http5xx ?? 0,
        httpUnknown: row.httpUnknown ?? 0,
        cwvGood: row.cwvGood ?? 0,
        cwvTotal: row.cwvTotal ?? 0,
        sitemapCovered: row.sitemapCovered ?? 0,
        sitemapMissing: row.sitemapMissing ?? 0,
        sitemapOrphaned: row.sitemapOrphaned ?? 0,
      },
    })
    .execute();
}

export type OnpageSignalRow = {
  projectId: number;
  validForDate: string;
  http4xx: number;
  http5xx: number;
  cwvGood: number;
  cwvTotal: number;
  sitemapMissing: number;
};

/**
 * The newest rollup row per project, for the Properties list.
 *
 * `sinceDate` is not a filter anyone asked for, it is a floor: without it the
 * scan walks every day this project has ever been crawled to find one row.
 * A project whose last crawl is older than the floor reports no signals,
 * which is the honest answer for a list that says "as of the last crawl".
 */
export async function findLatestSignalsByProjectIds(
  projectIds: number[],
  sinceDate: string,
): Promise<OnpageSignalRow[]> {
  if (projectIds.length === 0) return [];

  return db
    .selectDistinctOn([onpageDaily.projectId], {
      projectId: onpageDaily.projectId,
      validForDate: onpageDaily.validForDate,
      http4xx: onpageDaily.http4xx,
      http5xx: onpageDaily.http5xx,
      cwvGood: onpageDaily.cwvGood,
      cwvTotal: onpageDaily.cwvTotal,
      sitemapMissing: onpageDaily.sitemapMissing,
    })
    .from(onpageDaily)
    .where(
      and(
        inArray(onpageDaily.projectId, projectIds),
        gte(onpageDaily.validForDate, sinceDate),
      ),
    )
    .orderBy(onpageDaily.projectId, desc(onpageDaily.validForDate));
}

/** Oldest first — the chart consumes the series in chronological order. */
export async function listByDateRange(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<OnpageDailyRow[]> {
  return db
    .select()
    .from(onpageDaily)
    .where(
      and(
        eq(onpageDaily.projectId, projectId),
        gte(onpageDaily.validForDate, startDate),
        lte(onpageDaily.validForDate, endDate),
      ),
    )
    .orderBy(onpageDaily.validForDate);
}

/** The newest row at or before `onDate`, used for the comparison window. */
export async function findLatestOnOrBefore(
  projectId: number,
  onDate: string,
): Promise<OnpageDailyRow | undefined> {
  const [row] = await db
    .select()
    .from(onpageDaily)
    .where(
      and(
        eq(onpageDaily.projectId, projectId),
        lte(onpageDaily.validForDate, onDate),
      ),
    )
    .orderBy(desc(onpageDaily.validForDate))
    .limit(1);

  return row;
}
