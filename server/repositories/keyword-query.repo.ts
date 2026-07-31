import { and, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQuery,
  gscDailyQueryPage,
  keywordQueries,
} from "#server/db/schema.postgres";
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

// ---- GSC keyword-query refresh (relocated from server/utils/project-keyword-queries.ts) ----

export type AggregatedKeywordQueryRow = {
  query: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

export type AggregatedKeywordQueryPageRow = AggregatedKeywordQueryRow & {
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

/**
 * Per-query first/last-seen dates across `gsc_daily_query` for the given
 * properties. Consumed by the keyword-queries refresh service
 * (server/services/gsc/keyword-queries-refresh.ts).
 */
export async function aggregateQueryDatesByProperties(
  propertyIds: number[],
): Promise<AggregatedKeywordQueryRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      query: sql<string>`${gscDailyQuery.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQuery.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQuery.date})`,
    })
    .from(gscDailyQuery)
    .where(inArray(gscDailyQuery.projectGscPropertyId, propertyIds))
    .groupBy(sql`${gscDailyQuery.query}`)
    .execute()) as AggregatedKeywordQueryRow[];
}

/**
 * Per-(query, pageUrl) first/last-seen dates and summed metrics across
 * `gsc_daily_query_page` for the given properties — the candidate rows the
 * refresh derives each query's strongest target page from. Consumed by the
 * keyword-queries refresh service.
 */
export async function aggregateQueryPageDatesByProperties(
  propertyIds: number[],
): Promise<AggregatedKeywordQueryPageRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQueryPage.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQueryPage.date})`,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
      position: sql<number>`
        SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryPage)
    .where(inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds))
    .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as AggregatedKeywordQueryPageRow[];
}

export type KeywordQueryUpsertRow = {
  query: string;
  normalizedQuery: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

/**
 * Upserts a chunk of `keyword_queries` rows keyed on `(projectId,
 * normalizedQuery)`. Deliberately does not touch `targetPageId` /
 * `targetPageUrl` on either insert or the conflict update — those columns
 * are user-owned via the keyword-target-pages feature, and this GSC refresh
 * path must never derive or overwrite a user's target-page assignment (see
 * server/repositories/__tests__/keyword-query.repo.test.ts, relocated from
 * server/utils/__tests__/project-keyword-queries.test.ts's
 * "refreshProjectKeywordQueriesFromGsc source contract" case).
 */
export async function upsertKeywordQueriesChunk(
  projectId: number,
  rows: KeywordQueryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(keywordQueries)
    .values(
      rows.map((row) => ({
        projectId,
        query: row.query,
        normalizedQuery: row.normalizedQuery,
        firstSeenDate: row.firstSeenDate,
        lastSeenDate: row.lastSeenDate,
      })),
    )
    .onConflictDoUpdate({
      target: [
        keywordQueries.projectId,
        keywordQueries.normalizedQuery,
      ] as never,
      set: {
        query: sql.raw(`EXCLUDED.query`),
        firstSeenDate: sql.raw(`EXCLUDED.first_seen_date`),
        lastSeenDate: sql.raw(`EXCLUDED.last_seen_date`),
        updatedAt: sql`now()`,
      },
    })
    .execute();
}
