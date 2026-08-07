import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQueryPage,
  keywordQueries,
  pages,
} from "#server/db/schema.postgres";

export type KeywordQueryRow = typeof keywordQueries.$inferSelect;
export type TargetPageRow = { id: number; cuid: string; url: string };

export type KeywordTargetRankingRow = {
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * A project's `keyword_queries` row matched by its own cuid. Consumed by
 * server/utils/project-keyword-target-pages.ts's
 * `resolveProjectAndKeywordQueryForUser`, which tries a cuid match first
 * before falling back to a normalized-query match.
 */
export async function findKeywordQueryByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<KeywordQueryRow | undefined> {
  const [row] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.cuid, cuid),
      ),
    )
    .limit(1);

  return row;
}

/**
 * A project's `keyword_queries` row matched by its normalized query text —
 * the fallback lookup in `resolveProjectAndKeywordQueryForUser` when the
 * route param isn't a known cuid.
 */
export async function findKeywordQueryByProjectAndNormalizedQuery(
  projectId: number,
  normalizedQuery: string,
): Promise<KeywordQueryRow | undefined> {
  const [row] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.normalizedQuery, normalizedQuery),
      ),
    )
    .limit(1);

  return row;
}

/**
 * A project's `pages` row matched by its own cuid — the target-page lookup
 * in `setKeywordQueryTargetPageForUser`. Distinct from
 * `page.repo.ts#findByProjectAndIdentifiers` (which matches by a set of
 * ids/urls); this is a single-cuid lookup specific to the target-page flow.
 */
export async function findTargetPageByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<TargetPageRow | undefined> {
  const [row] = await db
    .select({ id: pages.id, cuid: pages.cuid, url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, projectId), eq(pages.cuid, cuid)))
    .limit(1);

  return row;
}

/**
 * Sets or clears a `keyword_queries` row's target page — both
 * `setKeywordQueryTargetPageForUser` (targetPageId set, targetPageUrl
 * cleared) and `clearKeywordQueryTargetPageForUser` (both cleared) go
 * through this single update, matched by id, returning the updated row (or
 * `undefined` if the id no longer matched anything).
 */
export async function updateKeywordQueryTargetPage(
  keywordQueryId: number,
  values: {
    targetPageId: number | null;
    targetPageUrl: string | null;
    updatedAt: Date;
  },
): Promise<KeywordQueryRow | undefined> {
  const rows = await db
    .update(keywordQueries)
    .set(values)
    .where(eq(keywordQueries.id, keywordQueryId))
    .returning();

  return rows[0];
}

/**
 * Per-page ranking totals (clicks/impressions/weighted-average position)
 * from `gsc_daily_query_page` for a single query text, bounded in SQL by
 * `[startDate, endDate]` — `gsc_daily_query_page` is a TimescaleDB
 * hypertable chunked by `date`, so the bound must stay a SQL predicate (see
 * server/repositories/gsc-daily-query.repo.ts). Consumed by
 * `setKeywordQueryTargetPageForUser` to compute the new target's ranking
 * status. Returns `[]` without querying when `propertyIds` is empty.
 */
export async function rankingRowsForQuery(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryText: string,
): Promise<KeywordTargetRankingRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: gscDailyQueryPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
      position: sql<
        number | null
      >`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .groupBy(gscDailyQueryPage.pageUrl)) as KeywordTargetRankingRow[];
}
