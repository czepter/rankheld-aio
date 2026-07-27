import { and, eq, gte, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { pages } from "#server/db/schema.postgres";

export type PageRow = typeof pages.$inferSelect;

/**
 * Every `pages` row for a project. Consumed by
 * server/services/performance/overview.ts to resolve page identities
 * (id/cuid/url/title/canonicalUrl) for `topPages`.
 */
export async function listByProjectId(projectId: number): Promise<PageRow[]> {
  return db.select().from(pages).where(eq(pages.projectId, projectId));
}

export type FirstSeenDailyCountRow = {
  date: unknown;
  count: unknown;
};

/**
 * Per-day count of pages first seen inside `[startDate, endDate]`. Page
 * first-seen has no country dimension, so this series is independent of any
 * country filter. Consumed by server/services/performance/overview.ts's
 * ranking trend.
 */
export async function firstSeenDailyCounts(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<FirstSeenDailyCountRow[]> {
  return db
    .select({
      date: sql`${pages.firstSeenDate}`,
      count: sql`COUNT(*)`,
    })
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        gte(pages.firstSeenDate, startDate),
        lte(pages.firstSeenDate, endDate),
      ),
    )
    .groupBy(sql`${pages.firstSeenDate}`)
    .execute();
}

/**
 * Period "reach" for new pages: total count of pages first seen inside
 * `[startDate, endDate]`. Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `newPageReach` closure.
 */
export async function firstSeenCount(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<{ count: unknown } | undefined> {
  const [row] = await db
    .select({ count: sql`COUNT(*)` })
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        gte(pages.firstSeenDate, startDate),
        lte(pages.firstSeenDate, endDate),
      ),
    )
    .execute();
  return row;
}
