import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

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

const QUERY_LOOKUP_CHUNK = 1000;

/**
 * Every `keyword_queries` row for a project. Consumed by
 * `getProjectKeywordQueriesByNormalizedQuery` in
 * server/services/gsc/keyword-queries-refresh.ts. Performance read paths
 * should use scoped lookups (`listByNormalizedQueries`,
 * `findByCuidOrNormalizedQueries`, `cuidsByNormalizedQueries`, or
 * `earliestFirstSeenDate`) instead of loading the entire table.
 */
export async function listByProjectId(
  projectId: number,
): Promise<KeywordQueryRow[]> {
  return db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, projectId));
}

/**
 * `keyword_queries` rows for a project matching any of `normalizedQueries`,
 * chunked by 1,000 so lookups hit `keyword_queries_project_normalized_unique`
 * without exceeding parameter limits or scanning the full project table.
 * Returns `[]` without querying when `normalizedQueries` is empty.
 */
export async function listByNormalizedQueries(
  projectId: number,
  normalizedQueries: readonly string[],
): Promise<KeywordQueryRow[]> {
  const unique = Array.from(new Set(normalizedQueries));
  if (unique.length === 0) return [];

  const result: KeywordQueryRow[] = [];
  for (let start = 0; start < unique.length; start += QUERY_LOOKUP_CHUNK) {
    const chunk = unique.slice(start, start + QUERY_LOOKUP_CHUNK);
    const rows = await db
      .select()
      .from(keywordQueries)
      .where(
        and(
          eq(keywordQueries.projectId, projectId),
          inArray(keywordQueries.normalizedQuery, chunk),
        ),
      );
    result.push(...rows);
  }
  return result;
}

/**
 * Looks up candidate `keyword_queries` rows for a single query-detail request
 * by `cuid` and/or a small list of `normalizedQueries` (hitting
 * `keyword_queries_cuid_unique` and
 * `keyword_queries_project_normalized_unique`). Callers apply their own
 * precedence over the 0–3 returned rows.
 */
export async function findByCuidOrNormalizedQueries(
  projectId: number,
  lookup: {
    cuid?: string;
    normalizedQueries?: readonly string[];
  },
): Promise<KeywordQueryRow[]> {
  const uniqueNormalized = Array.from(new Set(lookup.normalizedQueries ?? []));
  const predicates: SQL[] = [];

  if (lookup.cuid !== undefined && lookup.cuid.length > 0) {
    predicates.push(eq(keywordQueries.cuid, lookup.cuid));
  }
  if (uniqueNormalized.length > 0) {
    predicates.push(inArray(keywordQueries.normalizedQuery, uniqueNormalized));
  }

  if (predicates.length === 0) return [];

  const match = predicates.length === 1 ? predicates[0]! : or(...predicates)!;

  return db
    .select()
    .from(keywordQueries)
    .where(and(eq(keywordQueries.projectId, projectId), match));
}

/**
 * Earliest non-null `first_seen_date` across all `keyword_queries` rows for
 * the project (including the synthetic unassigned row, matching the
 * project-wide `historyStart` check in `queries-list.ts`). Returns `null` when
 * the project has no rows with a `first_seen_date`.
 */
export async function earliestFirstSeenDate(
  projectId: number,
): Promise<string | null> {
  const [row] = await db
    .select({
      earliest: sql<string | null>`MIN(${keywordQueries.firstSeenDate})`,
    })
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, projectId));

  return row?.earliest ? String(row.earliest) : null;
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
        ne(keywordQueries.normalizedQuery, UNASSIGNED_KEYWORD_NORMALIZED_QUERY),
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
        ne(keywordQueries.normalizedQuery, UNASSIGNED_KEYWORD_NORMALIZED_QUERY),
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
      target: [
        keywordQueries.projectId,
        keywordQueries.normalizedQuery,
      ] as never,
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

export type KeywordQueryDateRange = {
  startDate?: string;
  endDate?: string;
};

export type AggregatedKeywordQueryRow = {
  query: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

/**
 * Per-query first/last-seen dates across `gsc_daily_query` for the given
 * properties, optionally bounded to `[startDate, endDate]` for TimescaleDB
 * chunk exclusion. Consumed by the keyword-queries refresh service
 * (server/services/gsc/keyword-queries-refresh.ts).
 */
export async function aggregateQueryDatesByProperties(
  propertyIds: number[],
  range?: KeywordQueryDateRange,
): Promise<AggregatedKeywordQueryRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates: SQL[] = [
    inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
  ];
  if (range?.startDate !== undefined) {
    predicates.push(gte(gscDailyQuery.date, range.startDate));
  }
  if (range?.endDate !== undefined) {
    predicates.push(lte(gscDailyQuery.date, range.endDate));
  }

  return (await db
    .select({
      query: sql<string>`${gscDailyQuery.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQuery.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQuery.date})`,
    })
    .from(gscDailyQuery)
    .where(predicates.length === 1 ? predicates[0]! : and(...predicates))
    .groupBy(sql`${gscDailyQuery.query}`)
    .execute()) as AggregatedKeywordQueryRow[];
}

/**
 * Per-query first/last-seen dates across `gsc_daily_query_page` for the given
 * properties, optionally bounded to `[startDate, endDate]`. Groups by `query`
 * only (omitting `page_url` and clicks/impressions/position/page_id
 * aggregates) because `upsertKeywordQueriesChunk` never writes
 * `targetPageId`/`targetPageUrl`. Consumed by the keyword-queries refresh
 * service.
 */
export async function aggregateQueryPageDatesByProperties(
  propertyIds: number[],
  range?: KeywordQueryDateRange,
): Promise<AggregatedKeywordQueryRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates: SQL[] = [
    inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
  ];
  if (range?.startDate !== undefined) {
    predicates.push(gte(gscDailyQueryPage.date, range.startDate));
  }
  if (range?.endDate !== undefined) {
    predicates.push(lte(gscDailyQueryPage.date, range.endDate));
  }

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQueryPage.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQueryPage.date})`,
    })
    .from(gscDailyQueryPage)
    .where(predicates.length === 1 ? predicates[0]! : and(...predicates))
    .groupBy(sql`${gscDailyQueryPage.query}`)
    .execute()) as AggregatedKeywordQueryRow[];
}

export type KeywordQueryUpsertRow = {
  query: string;
  normalizedQuery: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

/**
 * Upserts a chunk of `keyword_queries` rows keyed on `(projectId,
 * normalizedQuery)`, widening `firstSeenDate`/`lastSeenDate` monotonically
 * (NULL-safe `LEAST`/`GREATEST`) and preserving the earliest-seen `query`
 * casing so bounded date-window refreshes never shrink history or clobber
 * earlier casing.
 *
 * Deliberately does not touch `targetPageId` / `targetPageUrl` on either
 * insert or the conflict update — those columns are user-owned via the
 * keyword-target-pages feature, and this GSC refresh path must never derive
 * or overwrite a user's target-page assignment (see
 * server/repositories/__tests__/keyword-query.repo.test.ts).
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
        query: sql`
          CASE
            WHEN ${keywordQueries.firstSeenDate} IS NULL
              OR EXCLUDED.first_seen_date < ${keywordQueries.firstSeenDate}
            THEN EXCLUDED.query
            ELSE ${keywordQueries.query}
          END
        `,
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
        updatedAt: sql`now()`,
      },
    })
    .execute();
}

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

/** keyword_queries cuids by normalized query text, for the given texts. */
export async function cuidsByNormalizedQueries(
  projectId: number,
  normalizedQueries: string[],
): Promise<Map<string, string>> {
  if (normalizedQueries.length === 0) return new Map();

  const rows = await db
    .select({
      normalizedQuery: keywordQueries.normalizedQuery,
      cuid: keywordQueries.cuid,
    })
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        inArray(keywordQueries.normalizedQuery, normalizedQueries),
      ),
    );

  return new Map(rows.map((row) => [row.normalizedQuery, row.cuid]));
}

/**
 * Queries without a target page (neither a page id nor a URL), not counting
 * the "unassigned" row, plus the most recently seen one as an example.
 */
export async function countWithoutTarget(
  projectId: number,
): Promise<{ count: number; example: string | null }> {
  const rows = (await db.execute(sql`
    SELECT
      COUNT(*)::int AS count,
      (array_agg(query ORDER BY last_seen_date DESC NULLS LAST, query))[1] AS example
    FROM keyword_queries
    WHERE project_id = ${projectId}
      AND normalized_query <> ${UNASSIGNED_KEYWORD_NORMALIZED_QUERY}
      AND target_page_id IS NULL
      AND (target_page_url IS NULL OR target_page_url = '')
  `)) as unknown as { count: number; example: string | null }[];

  return rows[0] ?? { count: 0, example: null };
}

/** Search queries assigned to one of these pages, most recently seen first. */
export async function listByTargetPageIds(
  projectId: number,
  pageIds: number[],
): Promise<{ pageId: number; query: string }[]> {
  if (pageIds.length === 0) return [];
  const rows = await db
    .select({
      pageId: keywordQueries.targetPageId,
      query: keywordQueries.query,
    })
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        inArray(keywordQueries.targetPageId, pageIds),
      ),
    )
    .orderBy(desc(keywordQueries.lastSeenDate), asc(keywordQueries.id));

  return rows.map((row) => ({ pageId: row.pageId!, query: row.query }));
}

/**
 * First seen date per normalized query, for the given queries only (the
 * synthetic "unassigned" row is left out). Queries the project does not know
 * are absent.
 */
export async function firstSeenByNormalizedQueries(
  projectId: number,
  normalizedQueries: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  for (
    let start = 0;
    start < normalizedQueries.length;
    start += QUERY_LOOKUP_CHUNK
  ) {
    const chunk = normalizedQueries.slice(start, start + QUERY_LOOKUP_CHUNK);
    const rows = await db
      .select({
        query: keywordQueries.normalizedQuery,
        first: keywordQueries.firstSeenDate,
      })
      .from(keywordQueries)
      .where(
        and(
          eq(keywordQueries.projectId, projectId),
          ne(
            keywordQueries.normalizedQuery,
            UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
          ),
          inArray(keywordQueries.normalizedQuery, chunk),
        ),
      );
    for (const row of rows) {
      if (row.first) result.set(row.query, String(row.first));
    }
  }
  return result;
}
