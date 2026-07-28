import { and, eq, gte, lte, ne, sql } from "drizzle-orm";

import { db } from "#server/db";
import { keywordQueries } from "#server/db/schema.postgres";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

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

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): upserts the
 * synthetic "unassigned" keyword identity row, widening
 * `firstSeenDate`/`lastSeenDate` monotonically (LEAST/GREATEST vs EXCLUDED,
 * never shrinking on a narrower rerun) — moved verbatim from
 * `upsertKeywordIdentity` in
 * server/workers/processors/unassigned-keyword-derive.ts. The caller
 * short-circuits when there are zero dates to consider; that early return
 * stays in the caller, not here, since "nothing to upsert" is a
 * caller-observable branch pinned by that processor's characterization
 * tests.
 */
export async function upsertUnassignedIdentity(
  projectId: number,
  firstSeenDate: string,
  lastSeenDate: string,
): Promise<void> {
  await db
    .insert(keywordQueries)
    .values({
      projectId,
      query: UNASSIGNED_KEYWORD_QUERY,
      normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
      firstSeenDate,
      lastSeenDate,
      targetPageId: null,
      targetPageUrl: null,
    })
    .onConflictDoUpdate({
      target: [keywordQueries.projectId, keywordQueries.normalizedQuery] as never,
      set: {
        query: sql.raw(`EXCLUDED.query`),
        firstSeenDate: sql`
          LEAST(
            COALESCE(${keywordQueries.firstSeenDate}, EXCLUDED.first_seen_date),
            EXCLUDED.first_seen_date
          )
        `,
        lastSeenDate: sql`
          GREATEST(
            COALESCE(${keywordQueries.lastSeenDate}, EXCLUDED.last_seen_date),
            EXCLUDED.last_seen_date
          )
        `,
        targetPageId: null,
        targetPageUrl: null,
        updatedAt: sql`now()`,
      },
    })
    .execute();
}
