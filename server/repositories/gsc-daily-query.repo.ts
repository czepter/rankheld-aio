import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  biggestChanges,
  itemStats,
  type GscChangeSqlRow,
  type GscChangeWindow,
  type GscChangesSource,
  type GscItemStatRow,
} from "#server/repositories/gsc-changes-sql";
import { sqlList } from "#server/repositories/sql-list";
import {
  compactBrandText,
  isBrandSpecEmpty,
  isShortBrandTerm,
  type BrandMatchSpec,
  type BrandRule,
  type BrandSegment,
} from "~~/shared/utils/brand-match";
import {
  LINK_PAGE_ID_BATCH_SIZE,
  type LinkWindow,
} from "#server/repositories/gsc-daily-page.repo";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";

/**
 * Upsert helpers below are moved verbatim from the identical
 * `db.insert(...).onConflictDoUpdate(...)` blocks duplicated across
 * server/workers/processors/gsc-incremental.ts (unchunked, one call per GSC
 * API page) and gsc-backfill.ts (one call per `chunkRowsForInsert` chunk —
 * see server/services/gsc/level-upsert.ts, which both processors now share).
 */

export type DailyQueryUpsertRow = typeof gscDailyQuery.$inferInsert;
export type DailyQueryCountryUpsertRow =
  typeof gscDailyQueryCountry.$inferInsert;
export type DailyQueryPageUpsertRow = typeof gscDailyQueryPage.$inferInsert;

export async function upsertDailyQueryRows(
  rows: DailyQueryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQuery)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQuery.projectGscPropertyId,
        gscDailyQuery.date,
        gscDailyQuery.query,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export async function upsertDailyQueryCountryRows(
  rows: DailyQueryCountryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQueryCountry)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQueryCountry.projectGscPropertyId,
        gscDailyQueryCountry.date,
        gscDailyQueryCountry.query,
        gscDailyQueryCountry.country,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export async function upsertDailyQueryPageRows(
  rows: DailyQueryPageUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQueryPage)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQueryPage.projectGscPropertyId,
        gscDailyQueryPage.date,
        gscDailyQueryPage.query,
        gscDailyQueryPage.pageUrl,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): backfills `pageId`
 * onto every `gsc_daily_query_page` row for a property+url once the
 * corresponding `pages` row exists. Moved verbatim from the identical
 * `db.update(gscDailyQueryPage).set({ pageId }).where(...)` call in
 * server/workers/processors/page-discovery.ts.
 */
export async function linkPageId(
  projectGscPropertyId: number,
  pageUrl: string,
  pageId: number,
): Promise<void> {
  await db
    .update(gscDailyQueryPage)
    .set({ pageId })
    .where(
      and(
        eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId),
        eq(gscDailyQueryPage.pageUrl, pageUrl),
      ),
    )
    .execute();
}

/**
 * Batched form of `linkPageId`: chunked UPDATEs for a page-discovery run
 * instead of one per URL — see the identical rationale on
 * `linkPageIdBatch` in gsc-daily-page.repo.ts, which this mirrors.
 */
export async function linkPageIdBatch(
  projectGscPropertyId: number,
  urlToPageId: ReadonlyMap<string, number>,
  window: LinkWindow,
): Promise<void> {
  if (urlToPageId.size === 0) return;
  const entries = [...urlToPageId.entries()];

  for (let i = 0; i < entries.length; i += LINK_PAGE_ID_BATCH_SIZE) {
    const chunk = entries.slice(i, i + LINK_PAGE_ID_BATCH_SIZE);
    const urls = chunk.map(([url]) => url);
    const cases = chunk.map(([url, pageId]) => sql`WHEN ${url} THEN ${pageId}`);

    await db
      .update(gscDailyQueryPage)
      .set({
        pageId: sql`(CASE ${gscDailyQueryPage.pageUrl} ${sql.join(cases, sql` `)} END)::integer`,
      })
      .where(
        and(
          eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId),
          inArray(gscDailyQueryPage.pageUrl, urls),
          gte(gscDailyQueryPage.date, window.startDate),
          lte(gscDailyQueryPage.date, window.endDate),
          isNull(gscDailyQueryPage.pageId),
        ),
      )
      .execute();
  }
}

/**
 * Earliest `gsc_daily_query_page` date for a property, or null when it has no
 * rows. Lower bound for the windowed page-id backfill — see `LinkWindow` in
 * gsc-daily-page.repo.ts.
 */
export async function earliestPageDateByPropertyId(
  projectGscPropertyId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ date: gscDailyQueryPage.date })
    .from(gscDailyQueryPage)
    .where(eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId))
    .orderBy(asc(gscDailyQueryPage.date))
    .limit(1);

  return row?.date ?? null;
}

/**
 * Every method here is bounded by a mandatory `startDate`/`endDate` SQL
 * range. `gsc_daily_query`, `gsc_daily_query_country` and
 * `gsc_daily_query_page` are TimescaleDB hypertables chunked by `date`;
 * filtering in JS instead of SQL forces an Append-scan across every chunk
 * and transiently fails with `53200 out_of_memory`. See
 * server/repositories/gsc-daily.repo.ts for the same rationale on `gsc_daily`.
 */

export type DailyQueryRow = typeof gscDailyQuery.$inferSelect;

/**
 * Every raw `gsc_daily_query` row (one per property/date/query) in the given
 * date range. Bounded by mandatory `startDate`/`endDate`; callers that only
 * need top winners/losers should use `topWinnersAndLosersByDateRange` instead
 * of transferring raw daily rows into JS.
 */
export async function listByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<DailyQueryRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    );
}

export type QueryPerformanceSummaryRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type TopQueryWinnersAndLosers = {
  winners: QueryPerformanceSummaryRow[];
  losers: QueryPerformanceSummaryRow[];
};

type RawQueryWinnerLoserRow = {
  kind: "winner" | "loser";
  query: string;
  clicks: string | number;
  impressions: string | number;
  ctr: string | number | null;
  position: string | number | null;
};

/**
 * Top `limit` winner queries (highest clicks, then impressions) and top `limit`
 * loser queries (highest average position with `impressions > 0`, then
 * impressions) over `[startDate, endDate]` in a single CTE + `UNION ALL` query.
 *
 * Uses unweighted `AVG(ctr::double precision)` and `AVG(position::double
 * precision)` (casting `real` to `float8` to match JS float64 accumulation) and
 * preserves the zero-impression behavior of `analyzeProjectPerformanceForMcp`
 * (`winners` includes zero-impression rows; `losers` filters `impressions > 0`).
 */
export async function topWinnersAndLosersByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit = 10,
): Promise<TopQueryWinnersAndLosers> {
  if (propertyIds.length === 0 || limit <= 0) {
    return { winners: [], losers: [] };
  }

  const rows = (await db.execute(sql`
    WITH agg AS (
      SELECT
        ${gscDailyQuery.query} AS query,
        SUM(${gscDailyQuery.clicks}) AS clicks,
        SUM(${gscDailyQuery.impressions}) AS impressions,
        AVG(${gscDailyQuery.ctr}::double precision) AS ctr,
        AVG(${gscDailyQuery.position}::double precision) AS position
      FROM ${gscDailyQuery}
      WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
        AND ${gscDailyQuery.date} >= ${startDate}
        AND ${gscDailyQuery.date} <= ${endDate}
      GROUP BY ${gscDailyQuery.query}
    )
    (
      SELECT 'winner' AS kind, query, clicks, impressions, ctr, position
      FROM agg
      ORDER BY clicks DESC, impressions DESC, query ASC
      LIMIT ${limit}
    )
    UNION ALL
    (
      SELECT 'loser' AS kind, query, clicks, impressions, ctr, position
      FROM agg
      WHERE impressions > 0
      ORDER BY COALESCE(position, 0) DESC, impressions DESC, query ASC
      LIMIT ${limit}
    )
  `)) as unknown as RawQueryWinnerLoserRow[];

  const winners: QueryPerformanceSummaryRow[] = [];
  const losers: QueryPerformanceSummaryRow[] = [];

  for (const row of rows) {
    const mapped: QueryPerformanceSummaryRow = {
      query: row.query,
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
      ctr: row.ctr == null ? 0 : Number(row.ctr),
      position: row.position == null ? null : Number(row.position),
    };
    if (row.kind === "winner") {
      winners.push(mapped);
    } else if (row.kind === "loser") {
      losers.push(mapped);
    }
  }

  return { winners, losers };
}

/**
 * A brand filter for a query-level aggregation: the canonical match spec and
 * which side of it to keep.
 */
export type BrandScope = {
  spec: BrandMatchSpec;
  segment: BrandSegment;
};

/**
 * JavaScript's `\s` spelled out. Postgres' own `\s` depends on the database
 * locale and misses NBSP, U+3000 and the byte order mark, which the pure
 * matcher treats as whitespace; an explicit class keeps both sides identical.
 */
const JS_WHITESPACE_RUN =
  "[ \\t\\n\\v\\f\\r\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+";

/** `normalizeProjectKeywordQuery` in SQL: collapse whitespace, trim, lower-case. */
export function normalizedQuerySql(querySql: SQL): SQL {
  return sql`lower(btrim(regexp_replace(${querySql}, ${JS_WHITESPACE_RUN}::text, ' ', 'g')))`;
}

/** SQL twin of `containsTerm` in shared/utils/brand-match.ts. */
function containsTermSql(normalized: SQL, term: string): SQL {
  if (isShortBrandTerm(term)) {
    return sql`position((${" " + term + " "})::text in (' ' || ${normalized} || ' ')) > 0`;
  }
  return sql`(position((${term})::text in ${normalized}) > 0 OR position((${compactBrandText(term)})::text in replace(${normalized}, ' ', '')) > 0)`;
}

/** SQL twin of `matchesRule` in shared/utils/brand-match.ts. */
function ruleSql(normalized: SQL, rule: BrandRule): SQL {
  switch (rule.mode) {
    case "contains":
      return containsTermSql(normalized, rule.term);
    case "exact":
      return sql`${normalized} = (${rule.term})::text`;
    case "starts_with":
      return sql`starts_with(${normalized}, (${rule.term})::text)`;
  }
}

function anyOf(parts: SQL[]): SQL {
  return parts.length === 0 ? sql`false` : sql`(${sql.join(parts, sql` OR `)})`;
}

/**
 * `classifyBrand` as a SQL boolean over an already normalised query text: a
 * matching `not_brand` rule wins, then any context term or `brand` rule makes
 * the query a brand query. The empty spec matches nothing (every query is
 * non-brand).
 */
function isBrandSql(normalized: SQL, spec: BrandMatchSpec): SQL {
  if (isBrandSpecEmpty(spec)) return sql`false`;

  const notBrand = anyOf(
    spec.rules
      .filter((rule) => rule.effect === "not_brand")
      .map((rule) => ruleSql(normalized, rule)),
  );
  const brandMatches = anyOf([
    ...spec.terms.map((term) => containsTermSql(normalized, term)),
    ...spec.rules
      .filter((rule) => rule.effect === "brand")
      .map((rule) => ruleSql(normalized, rule)),
  ]);
  return sql`(NOT ${notBrand} AND ${brandMatches})`;
}

/**
 * `SELECT query, is_brand`: the brand class of every distinct query text that
 * `distinctQueries` returns (a statement with one column named `query`, one
 * row per distinct text).
 *
 * The query text is normalised once per distinct text, in its own subquery,
 * and every rule compares against that column. Putting the predicate straight
 * into a HAVING or WHERE of the daily table would run it for each stored
 * daily row (a HAVING without aggregates is pushed into the WHERE) and repeat
 * the normalisation for each term.
 *
 * The same case table runs against this and against `classifyBrand`
 * (server/repositories/__tests__/brand-predicate.itest.ts).
 */
export function classifiedQueriesSql(
  distinctQueries: SQL,
  spec: BrandMatchSpec,
): SQL {
  return sql`
    SELECT n.query, ${isBrandSql(sql`n.nq`, spec)} AS is_brand
    FROM (
      SELECT d.query, ${normalizedQuerySql(sql`d.query`)} AS nq
      FROM (${distinctQueries}) d
    ) n
  `;
}

/**
 * A WHERE predicate keeping the rows of `queryColumn` whose query text is of
 * the wanted side. `distinctQueries` selects the distinct texts of the same
 * rows the outer statement reads (same property, dates and country), so only
 * those are classified, once each.
 */
export function brandQueryFilter(
  queryColumn: SQL,
  distinctQueries: SQL,
  scope: BrandScope,
): SQL {
  if (isBrandSpecEmpty(scope.spec)) {
    return scope.segment === "brand" ? sql`false` : sql`true`;
  }
  const wanted =
    scope.segment === "brand" ? sql`c.is_brand` : sql`NOT c.is_brand`;
  return sql`${queryColumn} IN (
    SELECT c.query FROM (${classifiedQueriesSql(distinctQueries, scope.spec)}) c
    WHERE ${wanted}
  )`;
}

export type AggregatedQueryRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentPosition: unknown;
  previousPosition: unknown;
};

/**
 * Per-query totals (clicks, impressions, weighted-average position, plus a
 * recent/previous weighted-average position split around `recentSince`/
 * `previousSince`) over `gsc_daily_query` (`country === "all"`) or
 * `gsc_daily_query_country`. Ordered by clicks descending, capped at 500 —
 * consumed by server/api/projects/[cuid]/queries.get.ts.
 */
export async function aggregatedQueriesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
  brand?: BrandScope,
  limit = 500,
): Promise<AggregatedQueryRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql`${gscDailyQuery.query}`,
        clicks: sql`SUM(${gscDailyQuery.clicks})`,
        impressions: sql`SUM(${gscDailyQuery.impressions})`,
        position: sql`
          SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
        `,
        recentPosition: sql`
          SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
        `,
        previousPosition: sql`
          SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
        `,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          brand
            ? brandQueryFilter(
                sql`${gscDailyQuery.query}`,
                sql`
                  SELECT DISTINCT ${gscDailyQuery.query} AS query
                  FROM ${gscDailyQuery}
                  WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
                    AND ${gscDailyQuery.date} >= ${startDate}
                    AND ${gscDailyQuery.date} <= ${endDate}
                `,
                brand,
              )
            : undefined,
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
      .limit(limit)
      .execute()) as AggregatedQueryRow[];
  }

  return (await db
    .select({
      query: sql`${gscDailyQueryCountry.query}`,
      clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
      position: sql`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
      recentPosition: sql`
        SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
      `,
      previousPosition: sql`
        SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        brand
          ? brandQueryFilter(
              sql`${gscDailyQueryCountry.query}`,
              sql`
                SELECT DISTINCT ${gscDailyQueryCountry.query} AS query
                FROM ${gscDailyQueryCountry}
                WHERE ${inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds)}
                  AND ${gscDailyQueryCountry.date} >= ${startDate}
                  AND ${gscDailyQueryCountry.date} <= ${endDate}
                  AND ${gscDailyQueryCountry.country} = ${country}
              `,
              brand,
            )
          : undefined,
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
    .limit(limit)
    .execute()) as AggregatedQueryRow[];
}

export type QueryImpressionsRow = {
  query: string;
  impressions: number;
  clicks: number;
  /** Impression-weighted average position; null when no impressions. */
  position: number | null;
};

/** Queries per `IN` list: far below the driver's parameter limit. */
const QUERY_BATCH = 1000;

/**
 * Impressions, clicks and the impression-weighted position of the given
 * queries over a date range (`gsc_daily_query`, all countries), for the keyword
 * gap (RANKH-53). One query per 1,000 queries, on the index
 * `(project_gsc_property_id, query, date)`; the date range is required, so no
 * call scans the whole history.
 *
 * `queries` are compared as stored: Search Console writes them lower case and
 * with single spaces, which is what `normalizeProjectKeywordQuery` produces,
 * so callers pass normalised queries. A query without a single impression in
 * the range is not returned: "no row" and "no impressions" mean the same.
 */
export async function impressionsByQueries(
  propertyIds: number[],
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<QueryImpressionsRow[]> {
  if (propertyIds.length === 0 || queries.length === 0) return [];
  const found: QueryImpressionsRow[] = [];
  for (let i = 0; i < queries.length; i += QUERY_BATCH) {
    const rows = await db
      .select({
        query: gscDailyQuery.query,
        impressions: sql<string>`SUM(${gscDailyQuery.impressions})`,
        clicks: sql<string>`SUM(${gscDailyQuery.clicks})`,
        position: sql<string | null>`
          SUM(${gscDailyQuery.position} * ${gscDailyQuery.impressions}) * 1.0 /
          NULLIF(SUM(${gscDailyQuery.impressions}), 0)
        `,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          inArray(gscDailyQuery.query, queries.slice(i, i + QUERY_BATCH)),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(gscDailyQuery.query)
      .having(sql`SUM(${gscDailyQuery.impressions}) > 0`);
    for (const row of rows) {
      found.push({
        query: row.query,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
        position: row.position === null ? null : Number(row.position),
      });
    }
  }
  return found;
}

export type AggregatedQueryPageRow = {
  query: string;
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * Per-(query, page) totals from `gsc_daily_query_page` for a fixed set of
 * query texts — the "which pages rank for this query" rows consumed by
 * server/api/projects/[cuid]/queries.get.ts. Returns `[]` without querying
 * when `queryTexts` is empty (there is nothing to join against).
 */
export async function aggregatedQueryPagesByQueries(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryTexts: string[],
): Promise<AggregatedQueryPageRow[]> {
  if (propertyIds.length === 0 || queryTexts.length === 0) return [];

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql`SUM(${gscDailyQueryPage.impressions})`,
      position: sql`
        SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        inArray(gscDailyQueryPage.query, queryTexts),
      ),
    )
    .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as AggregatedQueryPageRow[];
}

/**
 * Raw `gsc_daily_query` (`country === "all"`) or `gsc_daily_query_country`
 * rows for a single query text over a date range — consumed twice by
 * server/api/projects/[cuid]/queries/[query].get.ts (the current window and
 * the comparison window) and passed straight into
 * `aggregateProjectQueryDetail` for shaping.
 */
export async function queryDetailTrendRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryText: string,
  country: string,
) {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return db
      .select()
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          eq(gscDailyQuery.query, queryText),
        ),
      )
      .execute();
  }

  return db
    .select()
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        eq(gscDailyQueryCountry.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a single query text over a date
 * range — consumed twice by
 * server/api/projects/[cuid]/queries/[query].get.ts (current + comparison
 * window). Country-independent: `gsc_daily_query_page` has no country
 * dimension.
 */
export async function queryDetailPageRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryText: string,
) {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a single query text over a half-open
 * historical lookback window (`[startDate, beforeDate)`), used by
 * server/api/projects/[cuid]/queries/[query].get.ts to find pages that used
 * to rank for this query before the current window started. Callers compute
 * `startDate` via `subtractDaysIso(filters.startDate,
 * HISTORICAL_PAGE_LOOKBACK_DAYS)`; this repository only enforces the bound.
 */
export async function queryDetailHistoricalPageRows(
  propertyIds: number[],
  startDate: string,
  beforeDate: string,
  queryText: string,
) {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lt(gscDailyQueryPage.date, beforeDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a fixed page (identified by either its
 * numeric id or its URL, matching either equivalent-URL variant the same way
 * the original endpoint did) over a date range — consumed twice by
 * server/api/projects/[cuid]/pages/[slug].get.ts (current + comparison
 * window) to build the "top queries for this page" section. Returns `[]`
 * without querying when both `pageIds` and `pageUrls` are empty.
 */
export async function queryPageRowsByPages(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
) {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        or(
          inArray(gscDailyQueryPage.pageId, pageIds),
          inArray(gscDailyQueryPage.pageUrl, pageUrls),
        ),
      ),
    )
    .execute();
}

export type RankingKeywordCountRow = {
  date: unknown;
  top1: unknown;
  top3: unknown;
  top10: unknown;
};

/**
 * Per-day count of distinct queries whose that-day's position falls in the
 * top1/top3/top10 bucket, from `gsc_daily_query` (`country === "all"`) or
 * `gsc_daily_query_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's ranking trend.
 */
export async function rankingKeywordDailyCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<RankingKeywordCountRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql`${gscDailyQuery.date}`,
        top1: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 1)`,
        top3: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 3)`,
        top10: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 10)`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.date}`)
      .execute()) as RankingKeywordCountRow[];
  }

  return (await db
    .select({
      date: sql`${gscDailyQueryCountry.date}`,
      top1: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 1)`,
      top3: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 3)`,
      top10: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 10)`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.date}`)
    .execute()) as RankingKeywordCountRow[];
}

export type KeywordReachRow = {
  top1: unknown;
  top3: unknown;
  top10: unknown;
  total: unknown;
};

/**
 * Period "reach": count of distinct queries whose BEST position across the
 * whole `[startDate, endDate]` window falls in the top1/top3/top10 bucket
 * (as opposed to `rankingKeywordDailyCounts`, which counts per-day). `total`
 * is every distinct query of the window, whatever its position. It is counted
 * on its own, so the grouping only reads rows that can reach a bucket
 * (`position <= 10`).
 *
 * The caller (the overview service, Task 4) is responsible for bounding how
 * many of these run concurrently — see
 * server/api/projects/[cuid]/overview.get.ts's `REACH_QUERY_CONCURRENCY`
 * and `#server/utils/concurrency`. That bound spans this repository's
 * queries and gsc-daily-page.repo.ts's `pageReachCounts` together, so it
 * cannot live inside a single repository method.
 */
export async function keywordReachCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<KeywordReachRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const inWindow =
    country === "all"
      ? and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        )
      : and(
          inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
          gte(gscDailyQueryCountry.date, startDate),
          lte(gscDailyQueryCountry.date, endDate),
          eq(gscDailyQueryCountry.country, country),
        );

  const reachRows =
    country === "all"
      ? db
          .select({
            query: sql`${gscDailyQuery.query}`.as("query"),
            bestPosition: sql`MIN(${gscDailyQuery.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyQuery)
          .where(and(inWindow, lte(gscDailyQuery.position, 10)))
          .groupBy(sql`${gscDailyQuery.query}`)
          .as("ranking_keyword_reach_rows")
      : db
          .select({
            query: sql`${gscDailyQueryCountry.query}`.as("query"),
            bestPosition: sql`MIN(${gscDailyQueryCountry.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyQueryCountry)
          .where(and(inWindow, lte(gscDailyQueryCountry.position, 10)))
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .as("ranking_keyword_reach_rows");

  const [row] = await db
    .select({
      top1: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 1)`,
      top3: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 3)`,
      top10: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 10)`,
    })
    .from(reachRows)
    .execute();

  /* One after the other: the caller bounds how many queries run at once. */
  const [all] = await (
    country === "all"
      ? db
          .select({ total: sql`COUNT(DISTINCT ${gscDailyQuery.query})` })
          .from(gscDailyQuery)
          .where(inWindow)
      : db
          .select({ total: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query})` })
          .from(gscDailyQueryCountry)
          .where(inWindow)
  ).execute();

  return { ...row!, total: all!.total };
}

/**
 * Total clicks across all queries in a date range, from `gsc_daily_query`
 * (`country === "all"`) or `gsc_daily_query_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's `queryClicks` field.
 */
export async function queryClicksTotal(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<{ clicks: unknown } | undefined> {
  if (propertyIds.length === 0) return undefined;

  if (country === "all") {
    const [row] = await db
      .select({ clicks: sql`COALESCE(SUM(${gscDailyQuery.clicks}), 0)` })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .execute();
    return row;
  }

  const [row] = await db
    .select({ clicks: sql`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)` })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .execute();
  return row;
}

export type DailyPerformanceDriverRow = {
  date: string;
  query: string;
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  impressions: number;
  position: number;
};

/**
 * Per-(date, query, page) clicks/impressions/weighted-average-position rows
 * for a single day, from `gsc_daily_query_page` (`country === "all"`, with
 * page attribution) or `gsc_daily_query_country` (specific country, no page
 * attribution — `pageId`/`pageUrl` come back `NULL`), ordered by clicks then
 * impressions descending and capped at 100. Consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts's "drivers"
 * section for the selected day.
 */
export async function driverRowsForDate(
  propertyIds: number[],
  date: string,
  country: string,
): Promise<DailyPerformanceDriverRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDailyQueryPage.date}`,
        query: sql<string>`${gscDailyQueryPage.query}`,
        pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
        pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
        clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
        impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
        position: sql<number>`
          SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDailyQueryPage)
      .where(
        and(
          inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
          eq(gscDailyQueryPage.date, date),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.date}`,
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .orderBy(
        desc(sql`SUM(${gscDailyQueryPage.clicks})`),
        desc(sql`SUM(${gscDailyQueryPage.impressions})`),
      )
      .limit(100)
      .execute()) as DailyPerformanceDriverRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryCountry.date}`,
      query: sql<string>`${gscDailyQueryCountry.query}`,
      pageId: sql<number | null>`NULL`,
      pageUrl: sql<string | null>`NULL`,
      clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
      position: sql<number>`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        eq(gscDailyQueryCountry.date, date),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(
      sql`${gscDailyQueryCountry.date}`,
      sql`${gscDailyQueryCountry.query}`,
    )
    .orderBy(
      desc(sql`SUM(${gscDailyQueryCountry.clicks})`),
      desc(sql`SUM(${gscDailyQueryCountry.impressions})`),
    )
    .limit(100)
    .execute()) as DailyPerformanceDriverRow[];
}

/**
 * Same per-(date, query, page) shape as `driverRowsForDate`, unordered and
 * uncapped, over a date range — consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts's 7-day
 * baseline window, which needs every row (to compute a per-driver average)
 * rather than just the day's top 100.
 */
export async function driverRowsByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<DailyPerformanceDriverRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDailyQueryPage.date}`,
        query: sql<string>`${gscDailyQueryPage.query}`,
        pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
        pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
        clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
        impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
        position: sql<number>`
          SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDailyQueryPage)
      .where(
        and(
          inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
          gte(gscDailyQueryPage.date, startDate),
          lte(gscDailyQueryPage.date, endDate),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.date}`,
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .execute()) as DailyPerformanceDriverRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryCountry.date}`,
      query: sql<string>`${gscDailyQueryCountry.query}`,
      pageId: sql<number | null>`NULL`,
      pageUrl: sql<string | null>`NULL`,
      clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
      position: sql<number>`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(
      sql`${gscDailyQueryCountry.date}`,
      sql`${gscDailyQueryCountry.query}`,
    )
    .execute()) as DailyPerformanceDriverRow[];
}

export type TopQueryRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

/**
 * Top 10 queries by clicks over a date range, with raw (undivided)
 * recent/previous weighted-position totals — the caller divides them (see
 * `calculatePositionChange` in server/api/projects/[cuid]/overview.get.ts)
 * to compute the position `change` field. This is a different shape from
 * `aggregatedQueriesByDateRange` (which SQL-divides into `recentPosition`/
 * `previousPosition` directly and caps at 500 rows), so the two are kept as
 * separate methods rather than one parameterized query — merging them would
 * mean inventing a shared generic query builder the two callers don't
 * actually share.
 */
export async function topQueriesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
): Promise<TopQueryRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql`${gscDailyQuery.query}`,
        clicks: sql`SUM(${gscDailyQuery.clicks})`,
        impressions: sql`SUM(${gscDailyQuery.impressions})`,
        position: sql`
          SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
        `,
        recentWeightedPositionTotal: sql`
          SUM(
            CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
            THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        recentWeightTotal: sql`
          SUM(
            CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
            THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        previousWeightedPositionTotal: sql`
          SUM(
            CASE
              WHEN ${gscDailyQuery.date} >= ${previousSince}
               AND ${gscDailyQuery.date} < ${recentSince}
            THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        previousWeightTotal: sql`
          SUM(
            CASE
              WHEN ${gscDailyQuery.date} >= ${previousSince}
               AND ${gscDailyQuery.date} < ${recentSince}
            THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
      .limit(10)
      .execute()) as TopQueryRow[];
  }

  return (await db
    .select({
      query: sql`${gscDailyQueryCountry.query}`,
      clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
      position: sql`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
      recentWeightedPositionTotal: sql`
        SUM(
          CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
          THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      recentWeightTotal: sql`
        SUM(
          CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
          THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      previousWeightedPositionTotal: sql`
        SUM(
          CASE
            WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
             AND ${gscDailyQueryCountry.date} < ${recentSince}
          THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      previousWeightTotal: sql`
        SUM(
          CASE
            WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
             AND ${gscDailyQueryCountry.date} < ${recentSince}
          THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
    .limit(10)
    .execute()) as TopQueryRow[];
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The three functions
 * below back server/workers/processors/t2-derive.ts, moved verbatim (query
 * shape unchanged) from `getTopQueries`, `getQueryDailyValues` and
 * `countPositionChanges`.
 */

export type TopQueryByClicksRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/**
 * Top `limit` queries by summed clicks over `[startDate, endDate]` (both
 * inclusive, date-only strings), across the given property ids. Moved
 * verbatim from `getTopQueries`'s `gscDailyQuery` half (the
 * `unassigned_keyword_daily` synthetic row is merged in by the caller, not
 * here).
 */
export async function topQueriesByClicksInWindow(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit: number,
): Promise<TopQueryByClicksRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      query: gscDailyQuery.query,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`.mapWith(Number),
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`.mapWith(
        Number,
      ),
      ctr: sql<number>`AVG(${gscDailyQuery.ctr})`.mapWith(Number),
      position: sql<number>`AVG(${gscDailyQuery.position})`.mapWith(Number),
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .groupBy(gscDailyQuery.query)
    .orderBy((t) => desc(t.clicks))
    .limit(limit);
}

/**
 * Raw (ungrouped) daily clicks for one exact query, ordered by date — the
 * volatility input series. Moved verbatim from `getQueryDailyValues`.
 */
export async function clicksSeriesForQuery(
  propertyIds: number[],
  query: string,
  startDate: string,
  endDate: string,
): Promise<number[]> {
  if (propertyIds.length === 0) return [];

  const result = await db
    .select({ clicks: gscDailyQuery.clicks })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .orderBy(gscDailyQuery.date);

  return result.map((r) => r.clicks);
}

export type QueryPositionByDateRow = {
  position: number | null;
  date: string;
};

/**
 * Raw (ungrouped) `(position, date)` pairs for one exact query, ordered by
 * date — the caller counts how many times `position` changes between
 * consecutive days. Moved verbatim from `countPositionChanges`'s query (the
 * counting loop itself stays in the caller).
 */
export async function positionSeriesForQuery(
  propertyIds: number[],
  query: string,
  startDate: string,
  endDate: string,
): Promise<QueryPositionByDateRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      position: gscDailyQuery.position,
      date: gscDailyQuery.date,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .orderBy(gscDailyQuery.date);
}

export type QueryDailyClicksAndPositionRow = {
  query: string;
  date: string;
  clicks: number;
  position: number | null;
};

/**
 * Raw (ungrouped) `(query, date, clicks, position)` series for a batch of
 * exact queries over `[startDate, endDate]`, ordered by `(query, date)`.
 * Replaces per-query `clicksSeriesForQuery` + `positionSeriesForQuery` loops
 * in `t2-derive` with a single bounded hypertable scan on
 * `(project_gsc_property_id, query, date)`.
 */
export async function dailyClicksAndPositionSeriesForQueries(
  propertyIds: number[],
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<QueryDailyClicksAndPositionRow[]> {
  if (propertyIds.length === 0 || queries.length === 0) return [];

  return db
    .select({
      query: gscDailyQuery.query,
      date: gscDailyQuery.date,
      clicks: gscDailyQuery.clicks,
      position: gscDailyQuery.position,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        inArray(gscDailyQuery.query, queries),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .orderBy(asc(gscDailyQuery.query), asc(gscDailyQuery.date));
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The two functions
 * below back server/workers/processors/unassigned-keyword-derive.ts, moved
 * verbatim (query shape unchanged) from `loadDailyRows`'s `gscDailyQuery`
 * "assigned" half and `loadCountryRows`'s `gscDailyQueryCountry` half.
 * `endDate` stays optional, matching the original `dateRangePredicates`
 * helper.
 */

export type PropertyDateAssignedTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  clicks: number;
  impressions: number;
};

export async function sumAssignedByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateAssignedTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
    gte(gscDailyQuery.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyQuery.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyQuery.projectGscPropertyId,
      date: gscDailyQuery.date,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
    })
    .from(gscDailyQuery)
    .where(and(...predicates))
    .groupBy(gscDailyQuery.projectGscPropertyId, gscDailyQuery.date)
    .execute()) as PropertyDateAssignedTotalsRow[];
}

export type PropertyDateCountryAssignedTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  country: string;
  clicks: number;
  impressions: number;
};

export async function sumAssignedCountryByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateCountryAssignedTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
    gte(gscDailyQueryCountry.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyQueryCountry.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyQueryCountry.projectGscPropertyId,
      date: gscDailyQueryCountry.date,
      country: gscDailyQueryCountry.country,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
    })
    .from(gscDailyQueryCountry)
    .where(and(...predicates))
    .groupBy(
      gscDailyQueryCountry.projectGscPropertyId,
      gscDailyQueryCountry.date,
      gscDailyQueryCountry.country,
    )
    .execute()) as PropertyDateCountryAssignedTotalsRow[];
}

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

export type RecommendationCandidateParams = {
  /** Candidate pages returned, best first. */
  pageLimit: number;
  /**
   * Pages that are returned beyond `pageLimit` when they are candidates
   * (the pages of cards that are still open).
   */
  keepPageUrls?: readonly string[];
  /** Candidate queries returned per page. */
  queriesPerPage: number;
  reachMinPosition: number;
  reachMaxPosition: number;
  reachMinImpressions: number;
  /** CTR a query at the target position would get (fraction). */
  reachTargetCtr: number;
  snippetMaxPosition: number;
  snippetMinImpressions: number;
  /** Mean CTR of the project's queries at positions 1 to 3 and 4 to 10. */
  bucketCtrTop3: number | null;
  bucketCtrTop4to10: number | null;
};

export type RecommendationCandidateRow = {
  pageUrl: string;
  query: string;
  kind: "reach" | "snippet";
  clicks: number;
  impressions: number;
  position: number;
  possibleClicks: number;
  /** Sums over every candidate query of the page, not only those returned. */
  pageReachClicks: number;
  pageSnippetClicks: number;
  pageImpressions: number;
};

/**
 * Candidate (page, query) pairs of the window, aggregated in SQL, for the
 * best `pageLimit` pages (plus the `keepPageUrls` that are candidates). Position is impression-weighted, CTR comes from the
 * sums, and the bands are checked on the aggregate (never on daily rows). One
 * statement whatever the number of pages; at most `pageLimit * queriesPerPage`
 * rows leave the database.
 */
export async function recommendationCandidates(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  params: RecommendationCandidateParams,
): Promise<RecommendationCandidateRow[]> {
  if (propertyIds.length === 0) return [];

  const keep = params.keepPageUrls ?? [];
  const keepFilter =
    keep.length > 0 ? sql`OR page_url IN (${sqlList(keep)})` : sql``;

  const rows = await db.execute(sql`
    WITH agg AS (
      SELECT
        page_url,
        query,
        SUM(clicks)::float AS clicks,
        SUM(impressions)::float AS impressions,
        SUM(position * GREATEST(impressions, 1))::float
          / NULLIF(SUM(GREATEST(impressions, 1)), 0) AS position
      FROM gsc_daily_query_page
      WHERE ${inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds)}
        AND date >= ${startDate}
        AND date <= ${endDate}
      GROUP BY page_url, query
      HAVING SUM(impressions) > 0
    ),
    scored AS (
      SELECT
        *,
        clicks / impressions AS ctr,
        CASE
          WHEN position <= 3 THEN ${params.bucketCtrTop3}::float
          WHEN position <= 10 THEN ${params.bucketCtrTop4to10}::float
        END AS bucket_ctr
      FROM agg
      WHERE position IS NOT NULL
    ),
    valued AS (
      SELECT
        *,
        CASE
          WHEN position >= ${params.reachMinPosition}
            AND position <= ${params.reachMaxPosition}
            AND impressions >= ${params.reachMinImpressions}
          THEN impressions * GREATEST(0, ${params.reachTargetCtr}::float - ctr)
        END AS reach_value,
        CASE
          WHEN position <= ${params.snippetMaxPosition}
            AND impressions >= ${params.snippetMinImpressions}
            AND bucket_ctr IS NOT NULL
            AND ctr < bucket_ctr
          THEN impressions * GREATEST(0, bucket_ctr - ctr)
        END AS snippet_value
      FROM scored
    ),
    candidates AS (
      SELECT
        *,
        CASE
          WHEN reach_value IS NOT NULL
            AND (snippet_value IS NULL OR reach_value >= snippet_value)
            THEN 'reach'
          ELSE 'snippet'
        END AS kind,
        GREATEST(COALESCE(reach_value, 0), COALESCE(snippet_value, 0)) AS value
      FROM valued
      WHERE reach_value IS NOT NULL OR snippet_value IS NOT NULL
    ),
    page_totals AS (
      SELECT
        page_url,
        SUM(value) AS page_value,
        SUM(impressions) AS page_impressions,
        ROW_NUMBER() OVER (
          ORDER BY SUM(value) DESC, SUM(impressions) DESC, page_url ASC
        ) AS pos
      FROM candidates
      GROUP BY page_url
    ),
    best_pages AS (
      SELECT page_url, page_value, page_impressions
      FROM page_totals
      WHERE pos <= ${params.pageLimit}
        ${keepFilter}
    ),
    ranked AS (
      SELECT
        c.*,
        SUM(c.value) FILTER (WHERE c.kind = 'reach')
          OVER (PARTITION BY c.page_url) AS page_reach_clicks,
        SUM(c.value) FILTER (WHERE c.kind = 'snippet')
          OVER (PARTITION BY c.page_url) AS page_snippet_clicks,
        ROW_NUMBER() OVER (
          PARTITION BY c.page_url
          ORDER BY c.value DESC, c.impressions DESC, c.query ASC
        ) AS rn,
        b.page_value,
        b.page_impressions
      FROM candidates c
      JOIN best_pages b USING (page_url)
    )
    SELECT
      page_url AS "pageUrl",
      query,
      kind,
      clicks,
      impressions,
      position,
      value::float AS "possibleClicks",
      COALESCE(page_reach_clicks, 0)::float AS "pageReachClicks",
      COALESCE(page_snippet_clicks, 0)::float AS "pageSnippetClicks",
      page_impressions::float AS "pageImpressions"
    FROM ranked
    WHERE rn <= ${params.queriesPerPage}
    ORDER BY page_value DESC, page_impressions DESC, page_url ASC, rn ASC
  `);

  return rows as unknown as RecommendationCandidateRow[];
}

export type QueryPagePositionRow = {
  pageUrl: string;
  query: string;
  position: number;
};

/**
 * Impression-weighted position per (page, query) for a fixed set of pages and
 * query texts: the previous window of the candidate cards.
 */
export async function queryPagePositions(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageUrls: string[],
  queryTexts: string[],
): Promise<QueryPagePositionRow[]> {
  if (
    propertyIds.length === 0 ||
    pageUrls.length === 0 ||
    queryTexts.length === 0
  ) {
    return [];
  }

  const rows = await db.execute(sql`
    SELECT
      page_url AS "pageUrl",
      query,
      (SUM(position * GREATEST(impressions, 1))::float
        / NULLIF(SUM(GREATEST(impressions, 1)), 0)) AS position
    FROM gsc_daily_query_page
    WHERE ${inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds)}
      AND date >= ${startDate}
      AND date <= ${endDate}
      AND ${inArray(gscDailyQueryPage.pageUrl, pageUrls)}
      AND ${inArray(gscDailyQueryPage.query, queryTexts)}
    GROUP BY page_url, query
  `);

  return rows as unknown as QueryPagePositionRow[];
}

export type EffectPositionInput = {
  id: number;
  url: string;
  queries: string[];
  beforeStart: string;
  beforeEnd: string;
  afterStart: string;
  afterEnd: string;
};

export type EffectPositionRow = {
  id: number;
  beforePosition: number | null;
  afterPosition: number | null;
};

/**
 * Impression-weighted position of each card's queries on its page, before and
 * after its cutoff, for all cards in one statement.
 */
export async function effectPositions(
  propertyIds: number[],
  cards: EffectPositionInput[],
): Promise<EffectPositionRow[]> {
  if (propertyIds.length === 0 || cards.length === 0) return [];

  const payload = JSON.stringify(cards);
  // Constant bounds over all windows, so the planner can exclude chunks.
  const minDate = cards.reduce(
    (min, card) => (card.beforeStart < min ? card.beforeStart : min),
    cards[0]!.beforeStart,
  );
  const maxDate = cards.reduce(
    (max, card) => (card.afterEnd > max ? card.afterEnd : max),
    cards[0]!.afterEnd,
  );
  const rows = await db.execute(sql`
    WITH c AS (
      SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(
        id bigint, url text, queries jsonb,
        "beforeStart" date, "beforeEnd" date, "afterStart" date, "afterEnd" date
      )
    )
    SELECT
      c.id::int AS id,
      (SUM(qp.position * GREATEST(qp.impressions, 1))
          FILTER (WHERE qp.date BETWEEN c."beforeStart" AND c."beforeEnd")::float
        / NULLIF(SUM(GREATEST(qp.impressions, 1))
          FILTER (WHERE qp.date BETWEEN c."beforeStart" AND c."beforeEnd"), 0)
      ) AS "beforePosition",
      (SUM(qp.position * GREATEST(qp.impressions, 1))
          FILTER (WHERE qp.date BETWEEN c."afterStart" AND c."afterEnd")::float
        / NULLIF(SUM(GREATEST(qp.impressions, 1))
          FILTER (WHERE qp.date BETWEEN c."afterStart" AND c."afterEnd"), 0)
      ) AS "afterPosition"
    FROM c
    LEFT JOIN LATERAL jsonb_array_elements_text(c.queries) AS q(query) ON true
    LEFT JOIN gsc_daily_query_page qp
      ON qp.page_url = c.url
      AND qp.query = q.query
      AND qp.project_gsc_property_id IN (${sqlList(propertyIds)})
      AND qp.date >= ${minDate}::date AND qp.date <= ${maxDate}::date
      AND qp.date BETWEEN c."beforeStart" AND c."afterEnd"
    GROUP BY c.id
  `);

  return rows as unknown as EffectPositionRow[];
}

export type RecommendationTopQueryRow = { query: string; clicks: number };

/** The queries with the most clicks in the window. */
export async function topQueriesByClicks(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit: number,
): Promise<RecommendationTopQueryRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    SELECT query, SUM(clicks)::float AS clicks
    FROM gsc_daily_query
    WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
      AND date >= ${startDate}
      AND date <= ${endDate}
    GROUP BY query
    HAVING SUM(clicks) > 0
    ORDER BY SUM(clicks) DESC, query ASC
    LIMIT ${limit}
  `);

  return rows as unknown as RecommendationTopQueryRow[];
}

/**
 * The queries that gained and lost the most clicks between two windows, from
 * `gsc_daily_query` (`country === "all"`) or `gsc_daily_query_country`. A query
 * present in one window only counts with 0 on the other side and carries
 * `state` `new` or `dropped`. `brand` keeps only the brand or the non-brand
 * queries.
 */
function queryChangesSource(
  country: string,
  brand?: BrandScope,
): GscChangesSource {
  const byCountry = country !== "all";
  const table = byCountry ? gscDailyQueryCountry : gscDailyQuery;
  return {
    table,
    property: table.projectGscPropertyId,
    date: table.date,
    item: table.query,
    clicks: table.clicks,
    impressions: table.impressions,
    position: table.position,
    countryColumn: byCountry ? gscDailyQueryCountry.country : undefined,
    country,
    itemFilter: brand
      ? (distinctItems) =>
          brandQueryFilter(sql`${table.query}`, distinctItems, brand)
      : undefined,
  };
}

export async function biggestQueryChanges(
  propertyIds: number[],
  current: GscChangeWindow,
  previous: GscChangeWindow,
  country: string,
  limit: number,
  brand?: BrandScope,
): Promise<GscChangeSqlRow[]> {
  return biggestChanges(
    queryChangesSource(country, brand),
    propertyIds,
    current,
    previous,
    limit,
  );
}

/**
 * The per-query figures `biggestQueryChanges` ranks, for the queries whose
 * normalized text is in `keys`. One statement per 1,000 keys.
 */
export async function queryChangeStatsForKeys(
  propertyIds: number[],
  window: GscChangeWindow,
  country: string,
  keys: readonly string[],
): Promise<GscItemStatRow[]> {
  const source = queryChangesSource(country);
  const out: GscItemStatRow[] = [];
  for (let start = 0; start < keys.length; start += KEY_STAT_CHUNK) {
    const chunk = keys.slice(start, start + KEY_STAT_CHUNK);
    out.push(
      ...(await itemStats(
        source,
        propertyIds,
        window,
        sql`${normalizedQuerySql(sql`${source.item}`)} IN (${sqlList(chunk)})`,
      )),
    );
  }
  return out;
}

export type BrandPreviewQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
};

export type BrandPreviewResult = {
  queries: BrandPreviewQueryRow[];
  matchedQueries: number;
  matchedClicks: number;
  totalClicks: number;
};

/**
 * What a brand spec would match in the window, on `gsc_daily_query`: the
 * `limit` matched queries with the most clicks, how many queries matched, and
 * the matched clicks next to all query-level clicks (the share the UI shows).
 */
export async function previewBrandMatches(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  spec: BrandMatchSpec,
  limit: number,
): Promise<BrandPreviewResult> {
  if (propertyIds.length === 0) {
    return { queries: [], matchedQueries: 0, matchedClicks: 0, totalClicks: 0 };
  }

  const distinctQueries = sql`
    SELECT DISTINCT ${gscDailyQuery.query} AS query
    FROM ${gscDailyQuery}
    WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
      AND ${gscDailyQuery.date} >= ${startDate}
      AND ${gscDailyQuery.date} <= ${endDate}
  `;

  const rows = (await db.execute(sql`
    WITH totals AS (
      SELECT
        ${gscDailyQuery.query} AS query,
        SUM(${gscDailyQuery.clicks})::float AS clicks,
        SUM(${gscDailyQuery.impressions})::float AS impressions
      FROM ${gscDailyQuery}
      WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
        AND ${gscDailyQuery.date} >= ${startDate}
        AND ${gscDailyQuery.date} <= ${endDate}
      GROUP BY ${gscDailyQuery.query}
    ),
    classified AS (${classifiedQueriesSql(distinctQueries, spec)}),
    matched AS (
      SELECT t.* FROM totals t
      JOIN classified c ON c.query = t.query
      WHERE c.is_brand
    )
    SELECT
      query,
      clicks,
      impressions,
      (SELECT COUNT(*) FROM matched)::int AS "matchedQueries",
      (SELECT COALESCE(SUM(clicks), 0) FROM matched)::float AS "matchedClicks",
      (SELECT COALESCE(SUM(clicks), 0) FROM totals)::float AS "totalClicks"
    FROM matched
    ORDER BY clicks DESC, query ASC
    LIMIT ${limit}
  `)) as unknown as (BrandPreviewQueryRow & {
    matchedQueries: number;
    matchedClicks: number;
    totalClicks: number;
  })[];

  if (rows.length === 0) {
    const [total] = (await db.execute(sql`
      SELECT COALESCE(SUM(${gscDailyQuery.clicks}), 0)::float AS "totalClicks"
      FROM ${gscDailyQuery}
      WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
        AND ${gscDailyQuery.date} >= ${startDate}
        AND ${gscDailyQuery.date} <= ${endDate}
    `)) as unknown as { totalClicks: number }[];
    return {
      queries: [],
      matchedQueries: 0,
      matchedClicks: 0,
      totalClicks: Number(total?.totalClicks ?? 0),
    };
  }

  return {
    queries: rows.map((row) => ({
      query: row.query,
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
    })),
    matchedQueries: Number(rows[0]!.matchedQueries),
    matchedClicks: Number(rows[0]!.matchedClicks),
    totalClicks: Number(rows[0]!.totalClicks),
  };
}

/**
 * For each rule, how many distinct query texts of the window its pattern
 * matches, whatever its effect. Same order as `rules`.
 */
export async function countBrandRuleMatches(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  rules: readonly BrandRule[],
): Promise<number[]> {
  if (propertyIds.length === 0 || rules.length === 0) return rules.map(() => 0);

  const columns = rules.map(
    (rule, index) =>
      sql`(COUNT(*) FILTER (WHERE ${ruleSql(sql`n.nq`, rule)}))::int AS ${sql.identifier(`r${index}`)}`,
  );
  const [row] = (await db.execute(sql`
    SELECT ${sql.join(columns, sql`, `)}
    FROM (
      SELECT ${normalizedQuerySql(sql`d.query`)} AS nq
      FROM (
        SELECT DISTINCT ${gscDailyQuery.query} AS query
        FROM ${gscDailyQuery}
        WHERE ${inArray(gscDailyQuery.projectGscPropertyId, propertyIds)}
          AND ${gscDailyQuery.date} >= ${startDate}
          AND ${gscDailyQuery.date} <= ${endDate}
      ) d
    ) n
  `)) as unknown as Record<string, number>[];

  return rules.map((_, index) => Number(row?.[`r${index}`] ?? 0));
}

export type OpportunityPairBand = {
  minPosition: number;
  maxPosition: number;
  minImpressions: number;
  /** Pairs returned per page, most impressions first. */
  topPerPage: number;
};

/**
 * One row of {@link opportunityPairs}: a candidate (query, page) pair of the
 * window together with the totals of ALL candidate pairs of its page.
 */
export type OpportunityPairRow = {
  /** The variant of the page with the most impressions. */
  pageUrl: string;
  pageId: number | null;
  query: string;
  impressions: number;
  clicks: number;
  position: number;
  /** Sum of impressions of the page's candidate pairs. */
  pageImpressions: number;
  /** Sum of `impressions × position` of the page's candidate pairs. */
  pagePositionWeight: number;
  /** Number of candidate pairs of the page. */
  pagePairs: number;
};

/**
 * Candidate (query, page) pairs of a window, for the page-level search
 * opportunities (RANKH-66), in ONE statement.
 *
 * URL variants are one page: `http`/`https`, a leading `www.`, the case of
 * the host, a trailing slash and a `#fragment` are removed to form a page
 * key, and the rows of the variants are summed (impressions and clicks) with
 * an impression-weighted position. The representative URL is the variant with
 * the most impressions. LIMIT OF THE RULE: a `?query` string is part of the
 * key, so `/p?a=1` and `/p?a=2` stay separate pages (Search Console reports
 * them separately and Rankheld cannot tell which parameters change content).
 *
 * A pair is a candidate when its position over the whole window, after that
 * merge, lies in the band and it has enough impressions; the band is checked
 * on the aggregate, never on daily rows (see striking-distance.ts). Page
 * totals are computed with window functions over the candidate pairs, and
 * only the `topPerPage` pairs of each page leave the database, so the result
 * grows with the number of pages, not with the number of queries.
 *
 * `position` is cast to double before it is multiplied: the column is `real`,
 * and a float4 product would put a pair at 4.0 just below the lower edge.
 */
export async function opportunityPairs(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  band: OpportunityPairBand,
): Promise<OpportunityPairRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    WITH by_url AS (
      SELECT
        ${gscDailyQueryPage.pageUrl} AS page_url,
        ${gscDailyQueryPage.query} AS query,
        MAX(${gscDailyQueryPage.pageId}) AS page_id,
        SUM(${gscDailyQueryPage.impressions})::float8 AS impressions,
        SUM(${gscDailyQueryPage.clicks})::float8 AS clicks,
        SUM(${gscDailyQueryPage.position}::float8
              * GREATEST(${gscDailyQueryPage.impressions}, 1)) AS position_weight,
        SUM(GREATEST(${gscDailyQueryPage.impressions}, 1))::float8 AS weight
      FROM ${gscDailyQueryPage}
      WHERE ${inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds)}
        AND ${gscDailyQueryPage.date} >= ${startDate}
        AND ${gscDailyQueryPage.date} <= ${endDate}
      GROUP BY ${gscDailyQueryPage.pageUrl}, ${gscDailyQueryPage.query}
    ),
    parts AS (
      SELECT
        by_url.*,
        regexp_replace(split_part(page_url, '#', 1),
          '^[a-zA-Z][a-zA-Z0-9+.-]*://(www\\.)?', '', 'i') AS rest
      FROM by_url
    ),
    keyed AS (
      SELECT
        parts.*,
        lower(split_part(split_part(rest, '?', 1), '/', 1))
          || rtrim(substr(split_part(rest, '?', 1),
               length(split_part(split_part(rest, '?', 1), '/', 1)) + 1), '/')
          || CASE WHEN strpos(rest, '?') > 0
                  THEN substr(rest, strpos(rest, '?')) ELSE '' END
          AS page_key
      FROM parts
    ),
    pairs AS (
      SELECT
        page_key,
        query,
        MAX(page_id) AS page_id,
        SUM(impressions) AS impressions,
        SUM(clicks) AS clicks,
        SUM(position_weight) / NULLIF(SUM(weight), 0) AS position
      FROM keyed
      GROUP BY page_key, query
    ),
    candidates AS (
      SELECT * FROM pairs
      WHERE position >= ${band.minPosition}
        AND position <= ${band.maxPosition}
        AND impressions >= ${band.minImpressions}
    ),
    representative AS (
      SELECT DISTINCT ON (k.page_key) k.page_key, k.page_url
      FROM keyed k
      JOIN candidates c ON c.page_key = k.page_key AND c.query = k.query
      GROUP BY k.page_key, k.page_url
      ORDER BY k.page_key, SUM(k.impressions) DESC, k.page_url ASC
    ),
    ranked AS (
      SELECT
        page_key, query, impressions, clicks, position,
        MAX(page_id) OVER page AS page_id,
        SUM(impressions) OVER page AS page_impressions,
        SUM(impressions * position) OVER page AS page_position_weight,
        COUNT(*) OVER page AS page_pairs,
        ROW_NUMBER() OVER (
          PARTITION BY page_key
          ORDER BY impressions DESC, clicks DESC, query ASC
        ) AS rn
      FROM candidates
      WINDOW page AS (PARTITION BY page_key)
    )
    SELECT
      representative.page_url AS "pageUrl",
      ranked.page_id AS "pageId",
      ranked.query,
      ranked.impressions,
      ranked.clicks,
      ranked.position,
      ranked.page_impressions AS "pageImpressions",
      ranked.page_position_weight AS "pagePositionWeight",
      ranked.page_pairs::int AS "pagePairs"
    FROM ranked
    JOIN representative ON representative.page_key = ranked.page_key
    WHERE ranked.rn <= ${band.topPerPage}
    ORDER BY representative.page_url ASC, ranked.rn ASC
  `);

  return (rows as unknown as Array<Record<string, unknown>>).map((row) => ({
    pageUrl: String(row.pageUrl),
    pageId: row.pageId === null ? null : Number(row.pageId),
    query: String(row.query),
    impressions: Number(row.impressions),
    clicks: Number(row.clicks),
    position: Number(row.position),
    pageImpressions: Number(row.pageImpressions),
    pagePositionWeight: Number(row.pagePositionWeight),
    pagePairs: Number(row.pagePairs),
  }));
}

export type PageQueryTotal = {
  pageUrl: string;
  query: string;
  clicks: number;
  impressions: number;
};

/**
 * Per page URL the `perPage` queries with the most clicks, then impressions,
 * since `startDate`.
 */
export async function topQueriesPerPageUrl(args: {
  propertyIds: number[];
  startDate: string;
  pageUrls: string[];
  perPage: number;
}): Promise<PageQueryTotal[]> {
  if (args.propertyIds.length === 0 || args.pageUrls.length === 0) return [];

  const totals = db
    .select({
      pageUrl: gscDailyQueryPage.pageUrl,
      query: gscDailyQueryPage.query,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`.as("clicks"),
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`.as(
        "impressions",
      ),
      rank: sql<number>`ROW_NUMBER() OVER (
        PARTITION BY ${gscDailyQueryPage.pageUrl}
        ORDER BY SUM(${gscDailyQueryPage.clicks}) DESC,
                 SUM(${gscDailyQueryPage.impressions}) DESC,
                 ${gscDailyQueryPage.query}
      )`.as("rank"),
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, args.propertyIds),
        gte(gscDailyQueryPage.date, args.startDate),
        inArray(gscDailyQueryPage.pageUrl, args.pageUrls),
      ),
    )
    .groupBy(gscDailyQueryPage.pageUrl, gscDailyQueryPage.query)
    .as("totals");

  const rows = await db
    .select({
      pageUrl: totals.pageUrl,
      query: totals.query,
      clicks: totals.clicks,
      impressions: totals.impressions,
    })
    .from(totals)
    .where(lte(totals.rank, args.perPage))
    .orderBy(asc(totals.pageUrl), asc(totals.rank));

  return rows.map((row) => ({
    pageUrl: row.pageUrl,
    query: row.query,
    clicks: Number(row.clicks),
    impressions: Number(row.impressions),
  }));
}

export type GscKeyStatRow = {
  key: string;
  clicks: number;
  impressions: number;
  bestPosition: number | null;
  impressionPosition: number | null;
};

export type GscWeeklyKeyRow = {
  anchor: string;
  key: string;
  bestPosition: number;
  impressions: number;
};

const KEY_STAT_CHUNK = 1000;
const WEEKLY_ALSO_KEYS_CAP = 20000;

/**
 * Per-query totals of a window for the given queries only: clicks,
 * impressions, best daily position and impression-weighted position. Keys
 * Google has no row for are absent. Used to put the Bing keys next to their
 * Google figures (the all-keys scan stays with the reach counts).
 */
export async function keyStatsForQueries(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queries: readonly string[],
): Promise<GscKeyStatRow[]> {
  if (propertyIds.length === 0 || queries.length === 0) return [];
  const out: GscKeyStatRow[] = [];
  for (let start = 0; start < queries.length; start += KEY_STAT_CHUNK) {
    const chunk = queries.slice(start, start + KEY_STAT_CHUNK);
    const rows = (await db.execute(sql`
      SELECT
        ${normalizedQuerySql(sql`query`)} AS key,
        COALESCE(SUM(clicks), 0)::float8 AS clicks,
        COALESCE(SUM(impressions), 0)::float8 AS impressions,
        MIN(position)::float8 AS "bestPosition",
        (SUM(position::float8 * impressions) FILTER (WHERE impressions > 0)
          / NULLIF(SUM(impressions) FILTER (WHERE impressions > 0), 0))::float8
          AS "impressionPosition"
      FROM gsc_daily_query
      WHERE project_gsc_property_id IN (${sqlList(propertyIds)})
        AND date >= ${startDate}
        AND date <= ${endDate}
        AND ${normalizedQuerySql(sql`query`)} IN (${sqlList(chunk)})
      GROUP BY 1
    `)) as unknown as GscKeyStatRow[];
    out.push(...rows);
  }
  return out;
}

/**
 * Best position and impressions per (week, query) for the weeks that start on
 * `anchors` (each covers seven days). Only queries that reach the top ten in
 * that week come back, plus the queries in `alsoKeys` whatever their position,
 * so a query that Bing ranks high can be combined with its Google position.
 */
export async function weeklyBestPositions(
  propertyIds: number[],
  anchors: readonly string[],
  alsoKeys: readonly string[],
): Promise<GscWeeklyKeyRow[]> {
  if (propertyIds.length === 0 || anchors.length === 0) return [];
  const sorted = [...anchors].sort();
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const anchorList = sql.join(
    sorted.map((anchor) => sql`${anchor}::date`),
    sql`, `,
  );
  const also = alsoKeys.slice(0, WEEKLY_ALSO_KEYS_CAP);
  const rows = (await db.execute(sql`
    SELECT
      a.anchor::text AS anchor,
      q.query AS key,
      MIN(q.position)::float8 AS "bestPosition",
      SUM(q.impressions)::float8 AS impressions
    FROM gsc_daily_query q
    JOIN unnest(ARRAY[${anchorList}]) AS a(anchor)
      ON q.date BETWEEN a.anchor AND a.anchor + 6
    WHERE q.project_gsc_property_id IN (${sqlList(propertyIds)})
      AND q.date >= ${first}::date
      AND q.date <= ${last}::date + 6
    GROUP BY a.anchor, q.query
    HAVING MIN(q.position) <= 10
      ${also.length > 0 ? sql`OR q.query IN (${sqlList(also)})` : sql``}
  `)) as unknown as GscWeeklyKeyRow[];
  return rows;
}
