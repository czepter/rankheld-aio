import { and, eq, gte, lte, ne, sql } from "drizzle-orm";

import { db } from "#server/db";
import { keywordQueries } from "#server/db/schema.postgres";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

export type KeywordQueryRow = typeof keywordQueries.$inferSelect;

/**
 * Every `keyword_queries` row for a project. Consumed by
 * server/services/performance/overview.ts to build a
 * normalizedQuery -> row map (cuid/firstSeenDate/lastSeenDate for the
 * unassigned synthetic row and each real top query).
 */
export async function listByProjectId(
  projectId: number,
): Promise<KeywordQueryRow[]> {
  return db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, projectId));
}

export type FirstSeenDailyCountRow = {
  date: unknown;
  count: unknown;
};

/**
 * Per-day count of keywords first seen inside `[startDate, endDate]`,
 * excluding the synthetic "unassigned" keyword row (it has no first-seen
 * date of its own). New keywords are discovered project-wide — no country
 * dimension — so this is independent of any country filter. Consumed by
 * server/services/performance/overview.ts's ranking trend.
 */
export async function firstSeenDailyCounts(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<FirstSeenDailyCountRow[]> {
  return db
    .select({
      date: sql`${keywordQueries.firstSeenDate}`,
      count: sql`COUNT(*)`,
    })
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        ne(
          keywordQueries.normalizedQuery,
          UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        ),
        gte(keywordQueries.firstSeenDate, startDate),
        lte(keywordQueries.firstSeenDate, endDate),
      ),
    )
    .groupBy(sql`${keywordQueries.firstSeenDate}`)
    .execute();
}

/**
 * Period "reach" for new keywords: total count of keywords first seen inside
 * `[startDate, endDate]` (excluding the synthetic "unassigned" row). Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `newKeywordReach` closure.
 */
export async function firstSeenCount(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<{ count: unknown } | undefined> {
  const [row] = await db
    .select({ count: sql`COUNT(*)` })
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        ne(
          keywordQueries.normalizedQuery,
          UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        ),
        gte(keywordQueries.firstSeenDate, startDate),
        lte(keywordQueries.firstSeenDate, endDate),
      ),
    )
    .execute();
  return row;
}
