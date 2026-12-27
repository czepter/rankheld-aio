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
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): upsert helpers moved
 * verbatim from the identical `db.insert(...).onConflictDoUpdate(...)` blocks
 * duplicated across server/workers/processors/gsc-incremental.ts (unchunked)
 * and gsc-backfill.ts (chunked) — see server/repositories/gsc-daily.repo.ts
 * for the full rationale, and server/services/gsc/level-upsert.ts, which both
 * processors now share.
 */

export type DailyPageUpsertRow = typeof gscDailyPage.$inferInsert;
export type DailyPageCountryUpsertRow = typeof gscDailyPageCountry.$inferInsert;

export async function upsertDailyPageRows(
  rows: DailyPageUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyPage)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyPage.projectGscPropertyId,
        gscDailyPage.date,
        gscDailyPage.pageUrl,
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

export async function upsertDailyPageCountryRows(
  rows: DailyPageCountryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyPageCountry)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyPageCountry.projectGscPropertyId,
        gscDailyPageCountry.date,
        gscDailyPageCountry.pageUrl,
        gscDailyPageCountry.country,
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
 * ADDITIVE (sub-project 5): every distinct `pageUrl` that has appeared in
 * `gsc_daily_page` for a property. Moved verbatim from
 * `extractUrlsFromGscDailyPage` in server/workers/processors/page-discovery.ts
 * — that function's own try/catch + `[]`-on-error fallback stays in the
 * service layer, not here.
 */
// Lower bound so the planner can exclude chunks instead of Append-scanning
// every 30-day partition the property has ever had just to list distinct
// URLs. 90 days matches the bound already used elsewhere in this codebase
// (see snapshot.repo.ts#latestProjectSnapshot). This changes results for a
// property whose GSC data hasn't been synced in over 90 days: pages last
// active before that point stop being (re)discovered/touched by
// page-discovery on this run. That is safe here — the `pages` row for a URL
// discovered previously already exists and is not deleted by this bound; the
// only effect is that a very stale URL's `lastSeenDate` stops advancing,
// which is the correct signal for a page GSC hasn't reported in three months.
export const DISTINCT_PAGE_URLS_LOOKBACK_DAYS = 90;

function distinctPageUrlsLowerBound(): string {
  return subtractDaysIso(
    new Date().toISOString().slice(0, 10),
    DISTINCT_PAGE_URLS_LOOKBACK_DAYS,
  );
}

export async function distinctPageUrlsByPropertyId(
  projectGscPropertyId: number,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ pageUrl: gscDailyPage.pageUrl })
    .from(gscDailyPage)
    .where(
      and(
        eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId),
        gte(gscDailyPage.date, distinctPageUrlsLowerBound()),
      ),
    );

  return rows
    .map((row) => row.pageUrl)
    .filter((url): url is string => Boolean(url) && typeof url === "string");
}

/** Every URL with Search Console data from before `date`. */
export async function distinctPagesBefore(
  propertyIds: number[],
  date: string,
): Promise<{ pageUrl: string; pageId: number | null }[]> {
  return db
    .selectDistinct({
      pageUrl: gscDailyPage.pageUrl,
      pageId: gscDailyPage.pageId,
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        lt(gscDailyPage.date, date),
      ),
    );
}

/**
 * ADDITIVE (sub-project 5): backfills `pageId` onto every `gsc_daily_page` /
 * `gsc_daily_page_country` row for a property+url once the corresponding
 * `pages` row exists. Moved verbatim from the identical
 * `db.update(gscDailyPage).set({ pageId }).where(...)` /
 * `db.update(gscDailyPageCountry)...` pair in
 * server/workers/processors/page-discovery.ts.
 */
export async function linkPageId(
  projectGscPropertyId: number,
  pageUrl: string,
  pageId: number,
): Promise<void> {
  await db
    .update(gscDailyPage)
    .set({ pageId })
    .where(
      and(
        eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId),
        eq(gscDailyPage.pageUrl, pageUrl),
      ),
    )
    .execute();
}

export async function linkPageIdCountry(
  projectGscPropertyId: number,
  pageUrl: string,
  pageId: number,
): Promise<void> {
  await db
    .update(gscDailyPageCountry)
    .set({ pageId })
    .where(
      and(
        eq(gscDailyPageCountry.projectGscPropertyId, projectGscPropertyId),
        eq(gscDailyPageCountry.pageUrl, pageUrl),
      ),
    )
    .execute();
}

/**
 * An inclusive `[startDate, endDate]` slice of a property's history.
 *
 * The page-id backfill takes one of these rather than running unbounded. Its
 * predicate has no `date` in it naturally — it links "every row that mentions
 * this URL", which spans all of history — so without a window the planner
 * builds an Append over every chunk the property has ever had and holds them
 * all open at once. That is the `53200 out_of_memory` shape. The caller walks
 * the full history in windows instead; see `linkDiscoveredPagesToGscRows` in
 * server/services/pages/discovery.ts.
 */
export type LinkWindow = { startDate: string; endDate: string };

/**
 * Max URLs per batched `CASE ... WHEN` UPDATE. Each URL binds 3 parameters
 * (`WHEN $1 THEN $2` + `IN ($3)`), plus 3 fixed predicates, so 10,000 URLs
 * produce at most 30,003 bind parameters — safely below Postgres's 65,534
 * bind-parameter limit per statement.
 */
export const LINK_PAGE_ID_BATCH_SIZE = 10_000;

/**
 * Batched form of `linkPageId`/`linkPageIdCountry`: chunked UPDATEs per table
 * for a page-discovery run instead of one per URL. `urlToPageId` maps every
 * discovered URL to the `pages.id` it resolved to; the UPDATE's `SET` clause
 * is a `CASE pageUrl WHEN ... THEN ... END` so each chunk fans a different
 * `pageId` out to each matching `pageUrl` without exceeding Postgres's bind
 * parameter limit.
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
      .update(gscDailyPage)
      .set({
        pageId: sql`(CASE ${gscDailyPage.pageUrl} ${sql.join(cases, sql` `)} END)::integer`,
      })
      .where(
        and(
          eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId),
          inArray(gscDailyPage.pageUrl, urls),
          gte(gscDailyPage.date, window.startDate),
          lte(gscDailyPage.date, window.endDate),
          isNull(gscDailyPage.pageId),
        ),
      )
      .execute();
  }
}

export async function linkPageIdCountryBatch(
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
      .update(gscDailyPageCountry)
      .set({
        pageId: sql`(CASE ${gscDailyPageCountry.pageUrl} ${sql.join(cases, sql` `)} END)::integer`,
      })
      .where(
        and(
          eq(gscDailyPageCountry.projectGscPropertyId, projectGscPropertyId),
          inArray(gscDailyPageCountry.pageUrl, urls),
          gte(gscDailyPageCountry.date, window.startDate),
          lte(gscDailyPageCountry.date, window.endDate),
          isNull(gscDailyPageCountry.pageId),
        ),
      )
      .execute();
  }
}

/**
 * Earliest `date` this property has `gsc_daily_page` rows for, or null when it
 * has none. Serves the lower bound of the windowed page-id backfill.
 *
 * `ORDER BY date ASC LIMIT 1` against `gsc_daily_page_unique
 * (project_gsc_property_id, date, page_url)` — the same index-bounded shape
 * `coverageStartDate` uses in gsc-daily.repo.ts, and for the same reason: the
 * question is "where does this property's history start", which a date floor
 * would answer wrongly by construction.
 */
export async function earliestDateByPropertyId(
  projectGscPropertyId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ date: gscDailyPage.date })
    .from(gscDailyPage)
    .where(eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId))
    .orderBy(asc(gscDailyPage.date))
    .limit(1);

  return row?.date ?? null;
}

/** Earliest `gsc_daily_page_country` date for a property — see above. */
export async function earliestCountryDateByPropertyId(
  projectGscPropertyId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ date: gscDailyPageCountry.date })
    .from(gscDailyPageCountry)
    .where(eq(gscDailyPageCountry.projectGscPropertyId, projectGscPropertyId))
    .orderBy(asc(gscDailyPageCountry.date))
    .limit(1);

  return row?.date ?? null;
}

/**
 * Every method here is bounded by a mandatory `startDate`/`endDate` SQL
 * range. `gsc_daily_page` and `gsc_daily_page_country` are TimescaleDB
 * hypertables chunked by `date`; filtering in JS instead of SQL forces an
 * Append-scan across every chunk and transiently fails with `53200
 * out_of_memory`. See server/repositories/gsc-daily.repo.ts for the same
 * rationale on `gsc_daily`.
 */

export type DailyPageRow = typeof gscDailyPage.$inferSelect;

/**
 * Every raw `gsc_daily_page` row (one per property/date/page) in the given
 * date range. Bounded by mandatory `startDate`/`endDate`; callers that only
 * need top winners/losers should use `topWinnersAndLosersByDateRange` instead
 * of transferring raw daily rows into JS.
 */
export async function listByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<DailyPageRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, endDate),
      ),
    );
}

export type PagePerformanceSummaryRow = {
  pageUrl: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type TopPageWinnersAndLosers = {
  winners: PagePerformanceSummaryRow[];
  losers: PagePerformanceSummaryRow[];
};

type RawPageWinnerLoserRow = {
  kind: "winner" | "loser";
  pageUrl: string;
  clicks: string | number;
  impressions: string | number;
  ctr: string | number | null;
  position: string | number | null;
};

/**
 * Top `limit` winner pages (highest clicks, then impressions) and top `limit`
 * loser pages (highest average position with `impressions > 0`, then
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
): Promise<TopPageWinnersAndLosers> {
  if (propertyIds.length === 0 || limit <= 0) {
    return { winners: [], losers: [] };
  }

  const rows = (await db.execute(sql`
    WITH agg AS (
      SELECT
        ${gscDailyPage.pageUrl} AS page_url,
        SUM(${gscDailyPage.clicks}) AS clicks,
        SUM(${gscDailyPage.impressions}) AS impressions,
        AVG(${gscDailyPage.ctr}::double precision) AS ctr,
        AVG(${gscDailyPage.position}::double precision) AS position
      FROM ${gscDailyPage}
      WHERE ${inArray(gscDailyPage.projectGscPropertyId, propertyIds)}
        AND ${gscDailyPage.date} >= ${startDate}
        AND ${gscDailyPage.date} <= ${endDate}
      GROUP BY ${gscDailyPage.pageUrl}
    )
    (
      SELECT 'winner' AS kind, page_url AS "pageUrl", clicks, impressions, ctr, position
      FROM agg
      ORDER BY clicks DESC, impressions DESC, page_url ASC
      LIMIT ${limit}
    )
    UNION ALL
    (
      SELECT 'loser' AS kind, page_url AS "pageUrl", clicks, impressions, ctr, position
      FROM agg
      WHERE impressions > 0
      ORDER BY COALESCE(position, 0) DESC, impressions DESC, page_url ASC
      LIMIT ${limit}
    )
  `)) as unknown as RawPageWinnerLoserRow[];

  const winners: PagePerformanceSummaryRow[] = [];
  const losers: PagePerformanceSummaryRow[] = [];

  for (const row of rows) {
    const mapped: PagePerformanceSummaryRow = {
      pageUrl: row.pageUrl,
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

export type AggregatedPageRow = {
  pageId: unknown;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

/**
 * Per-page totals (clicks, impressions, weighted-average position, plus raw
 * recent/previous weighted-position totals for the caller to divide into a
 * position `change`) over `gsc_daily_page` (`country === "all"`) or
 * `gsc_daily_page_country`, ordered by clicks descending.
 *
 * The SELECT shape is byte-identical between
 * server/api/projects/[cuid]/pages.get.ts (no cap — every page) and
 * server/api/projects/[cuid]/overview.get.ts (`topPages`, capped at 10); the
 * only difference is the `LIMIT`, so `limit` is optional here rather than
 * duplicating the query for a `LIMIT`-only difference.
 */
export async function aggregatedPagesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
  limit?: number,
): Promise<AggregatedPageRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    const query = db
      .select({
        pageId: sql`MAX(${gscDailyPage.pageId})`,
        pageUrl: sql`${gscDailyPage.pageUrl}`,
        clicks: sql`SUM(${gscDailyPage.clicks})`,
        impressions: sql`SUM(${gscDailyPage.impressions})`,
        position: sql`SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)`,
        recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyPage.pageUrl}`)
      .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
      .$dynamic();

    return (await (
      limit === undefined ? query : query.limit(limit)
    ).execute()) as AggregatedPageRow[];
  }

  const query = db
    .select({
      pageId: sql`MAX(${gscDailyPageCountry.pageId})`,
      pageUrl: sql`${gscDailyPageCountry.pageUrl}`,
      clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
      impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
      position: sql`SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)`,
      recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
    .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
    .$dynamic();

  return (await (
    limit === undefined ? query : query.limit(limit)
  ).execute()) as AggregatedPageRow[];
}

/**
 * Raw `gsc_daily_page` (`country === "all"`) or `gsc_daily_page_country`
 * rows for a fixed page (identified by either its numeric id or one of its
 * equivalent URLs) over a date range — consumed twice by
 * server/api/projects/[cuid]/pages/[slug].get.ts (current + comparison
 * window). Returns `[]` without querying when both `pageIds` and `pageUrls`
 * are empty.
 */
export async function pageDetailTrendRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
  country: string,
) {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  if (country === "all") {
    return db
      .select()
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
          or(
            inArray(gscDailyPage.pageId, pageIds),
            inArray(gscDailyPage.pageUrl, pageUrls),
          ),
        ),
      )
      .execute();
  }

  return db
    .select()
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
        or(
          inArray(gscDailyPageCountry.pageId, pageIds),
          inArray(gscDailyPageCountry.pageUrl, pageUrls),
        ),
      ),
    )
    .execute();
}

export type RankingPageCountRow = {
  date: unknown;
  top10: unknown;
};

/**
 * Per-day count of distinct pages whose that-day's position falls in the
 * top10 bucket, from `gsc_daily_page` (`country === "all"`) or
 * `gsc_daily_page_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's ranking trend.
 */
export async function rankingPageDailyCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<RankingPageCountRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql`${gscDailyPage.date}`,
        top10: sql`COUNT(DISTINCT ${gscDailyPage.pageUrl}) FILTER (WHERE ${gscDailyPage.position} <= 10)`,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyPage.date}`)
      .execute()) as RankingPageCountRow[];
  }

  return (await db
    .select({
      date: sql`${gscDailyPageCountry.date}`,
      top10: sql`COUNT(DISTINCT ${gscDailyPageCountry.pageUrl}) FILTER (WHERE ${gscDailyPageCountry.position} <= 10)`,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.date}`)
    .execute()) as RankingPageCountRow[];
}

export type PageReachRow = {
  top10: unknown;
  total: unknown;
};

/**
 * Period "reach": count of distinct pages whose BEST position across the
 * whole `[startDate, endDate]` window falls in the top10 bucket (as opposed
 * to `rankingPageDailyCounts`, which counts per-day). Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `pageReach` closure,
 * including the `position <= 10` filter inside the inner MIN(position)
 * subquery. `total` is every distinct page of the window, counted on its own.
 *
 * See `keywordReachCounts` in gsc-daily-query.repo.ts for the note on why
 * the `REACH_QUERY_CONCURRENCY` bound stays in the service layer (Task 4)
 * rather than here: it spans this query and the keyword-reach query
 * together.
 */
export async function pageReachCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<PageReachRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const inWindow =
    country === "all"
      ? and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        )
      : and(
          inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
          gte(gscDailyPageCountry.date, startDate),
          lte(gscDailyPageCountry.date, endDate),
          eq(gscDailyPageCountry.country, country),
        );

  const reachRows =
    country === "all"
      ? db
          .select({
            pageUrl: sql`${gscDailyPage.pageUrl}`.as("page_url"),
            bestPosition: sql`MIN(${gscDailyPage.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyPage)
          .where(and(inWindow, lte(gscDailyPage.position, 10)))
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .as("ranking_page_reach_rows")
      : db
          .select({
            pageUrl: sql`${gscDailyPageCountry.pageUrl}`.as("page_url"),
            bestPosition: sql`MIN(${gscDailyPageCountry.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyPageCountry)
          .where(and(inWindow, lte(gscDailyPageCountry.position, 10)))
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .as("ranking_page_reach_rows");

  const [row] = await db
    .select({
      top10: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 10)`,
    })
    .from(reachRows)
    .execute();

  /* One after the other: the caller bounds how many queries run at once. */
  const [all] = await (
    country === "all"
      ? db
          .select({ total: sql`COUNT(DISTINCT ${gscDailyPage.pageUrl})` })
          .from(gscDailyPage)
          .where(inWindow)
      : db
          .select({
            total: sql`COUNT(DISTINCT ${gscDailyPageCountry.pageUrl})`,
          })
          .from(gscDailyPageCountry)
          .where(inWindow)
  ).execute();

  return { ...row!, total: all!.total };
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The two functions
 * below back server/workers/processors/t2-derive.ts, moved verbatim (query
 * shape unchanged) from `getTopPages` and `getPageDailyValues`.
 */

export type TopPageByClicksRow = {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/**
 * Top `limit` pages by summed clicks over `[startDate, endDate]` (both
 * inclusive, date-only strings), across the given property ids. Moved
 * verbatim from `getTopPages`.
 */
export async function topPagesByClicksInWindow(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit: number,
): Promise<TopPageByClicksRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      page: gscDailyPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyPage.clicks})`.mapWith(Number),
      impressions: sql<number>`SUM(${gscDailyPage.impressions})`.mapWith(
        Number,
      ),
      ctr: sql<number>`AVG(${gscDailyPage.ctr})`.mapWith(Number),
      position: sql<number>`AVG(${gscDailyPage.position})`.mapWith(Number),
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, endDate),
      ),
    )
    .groupBy(gscDailyPage.pageUrl)
    .orderBy((t) => desc(t.clicks))
    .limit(limit);
}

/**
 * Raw (ungrouped) daily clicks for one exact page url, ordered by date — the
 * volatility input series. Moved verbatim from `getPageDailyValues`.
 */
export async function clicksSeriesForPage(
  propertyIds: number[],
  pageUrl: string,
  startDate: string,
  endDate: string,
): Promise<number[]> {
  if (propertyIds.length === 0) return [];

  const result = await db
    .select({ clicks: gscDailyPage.clicks })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        eq(gscDailyPage.pageUrl, pageUrl),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, endDate),
      ),
    )
    .orderBy(gscDailyPage.date);

  return result.map((r) => r.clicks);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The two functions
 * below back server/workers/processors/unassigned-keyword-derive.ts, moved
 * verbatim (query shape unchanged) from `loadPageRows`'s `gscDailyPage`
 * "total" half and `gscDailyQueryPage` "assigned" half. `endDate` stays
 * optional, matching the original `dateRangePredicates` helper.
 */

export type PropertyDatePageTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
};

export async function sumPageByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDatePageTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyPage.projectGscPropertyId, propertyIds),
    gte(gscDailyPage.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyPage.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyPage.projectGscPropertyId,
      date: gscDailyPage.date,
      pageId: sql<number | null>`MAX(${gscDailyPage.pageId})`,
      pageUrl: gscDailyPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyPage.impressions})`,
    })
    .from(gscDailyPage)
    .where(and(...predicates))
    .groupBy(
      gscDailyPage.projectGscPropertyId,
      gscDailyPage.date,
      gscDailyPage.pageUrl,
    )
    .execute()) as PropertyDatePageTotalsRow[];
}

export async function sumQueryPageByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDatePageTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
    gte(gscDailyQueryPage.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyQueryPage.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyQueryPage.projectGscPropertyId,
      date: gscDailyQueryPage.date,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: gscDailyQueryPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
    })
    .from(gscDailyQueryPage)
    .where(and(...predicates))
    .groupBy(
      gscDailyQueryPage.projectGscPropertyId,
      gscDailyQueryPage.date,
      gscDailyQueryPage.pageUrl,
    )
    .execute()) as PropertyDatePageTotalsRow[];
}

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

export type PageWindowTotals = {
  pageUrl: string;
  clicks: number;
  impressions: number;
};

/** Clicks and impressions of the given pages over a window. */
export async function windowTotalsByUrls(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageUrls: string[],
): Promise<PageWindowTotals[]> {
  if (propertyIds.length === 0 || pageUrls.length === 0) return [];

  const rows = await db.execute(sql`
    SELECT
      page_url AS "pageUrl",
      SUM(clicks)::float AS clicks,
      SUM(impressions)::float AS impressions
    FROM gsc_daily_page
    WHERE ${inArray(gscDailyPage.projectGscPropertyId, propertyIds)}
      AND date >= ${startDate}
      AND date <= ${endDate}
      AND ${inArray(gscDailyPage.pageUrl, pageUrls)}
    GROUP BY page_url
  `);

  return rows as unknown as PageWindowTotals[];
}

export type EffectTotalsInput = {
  id: number;
  url: string;
  beforeStart: string;
  beforeEnd: string;
  afterStart: string;
  afterEnd: string;
};

export type EffectTotalsRow = {
  id: number;
  beforeClicks: number;
  beforeImpressions: number;
  afterClicks: number;
  afterImpressions: number;
};

/** Before and after totals of each card's page, all cards in one statement. */
export async function effectTotals(
  propertyIds: number[],
  cards: EffectTotalsInput[],
): Promise<EffectTotalsRow[]> {
  if (propertyIds.length === 0 || cards.length === 0) return [];

  const payload = JSON.stringify(cards);
  // Constant bounds over all windows: the planner needs literals to exclude
  // chunks, the recordset columns are not known at plan time.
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
        id bigint, url text,
        "beforeStart" date, "beforeEnd" date, "afterStart" date, "afterEnd" date
      )
    )
    SELECT
      c.id::int AS id,
      COALESCE(SUM(p.clicks) FILTER (
        WHERE p.date BETWEEN c."beforeStart" AND c."beforeEnd"), 0)::float AS "beforeClicks",
      COALESCE(SUM(p.impressions) FILTER (
        WHERE p.date BETWEEN c."beforeStart" AND c."beforeEnd"), 0)::float AS "beforeImpressions",
      COALESCE(SUM(p.clicks) FILTER (
        WHERE p.date BETWEEN c."afterStart" AND c."afterEnd"), 0)::float AS "afterClicks",
      COALESCE(SUM(p.impressions) FILTER (
        WHERE p.date BETWEEN c."afterStart" AND c."afterEnd"), 0)::float AS "afterImpressions"
    FROM c
    LEFT JOIN gsc_daily_page p
      ON p.page_url = c.url
      AND p.project_gsc_property_id IN (${sqlList(propertyIds)})
      AND p.date >= ${minDate}::date AND p.date <= ${maxDate}::date
      AND p.date BETWEEN c."beforeStart" AND c."afterEnd"
    GROUP BY c.id
  `);

  return rows as unknown as EffectTotalsRow[];
}

/**
 * The pages that gained and lost the most clicks between two windows, from
 * `gsc_daily_page` (`country === "all"`) or `gsc_daily_page_country`. A page
 * present in one window only counts with 0 on the other side and carries
 * `state` `new` or `dropped`.
 */
function pageChangesSource(country: string): GscChangesSource {
  const byCountry = country !== "all";
  const table = byCountry ? gscDailyPageCountry : gscDailyPage;
  return {
    table,
    property: table.projectGscPropertyId,
    date: table.date,
    item: table.pageUrl,
    clicks: table.clicks,
    impressions: table.impressions,
    position: table.position,
    countryColumn: byCountry ? gscDailyPageCountry.country : undefined,
    country,
    pageId: table.pageId,
  };
}

export async function biggestPageChanges(
  propertyIds: number[],
  current: GscChangeWindow,
  previous: GscChangeWindow,
  country: string,
  limit: number,
): Promise<GscChangeSqlRow[]> {
  return biggestChanges(
    pageChangesSource(country),
    propertyIds,
    current,
    previous,
    limit,
  );
}

/**
 * The per-page figures `biggestPageChanges` ranks, for the given page URLs
 * exactly as stored. One statement per 1,000 URLs.
 */
export async function pageChangeStatsForUrls(
  propertyIds: number[],
  window: GscChangeWindow,
  country: string,
  urls: readonly string[],
): Promise<GscItemStatRow[]> {
  const source = pageChangesSource(country);
  const out: GscItemStatRow[] = [];
  for (let start = 0; start < urls.length; start += PAGE_KEY_STAT_CHUNK) {
    const chunk = urls.slice(start, start + PAGE_KEY_STAT_CHUNK);
    out.push(
      ...(await itemStats(
        source,
        propertyIds,
        window,
        sql`${source.item} IN (${sqlList(chunk)})`,
      )),
    );
  }
  return out;
}

export type GscPageKeyStatRow = {
  key: string;
  clicks: number;
  impressions: number;
  bestPosition: number | null;
  impressionPosition: number | null;
};

export type GscPageWeeklyRow = {
  anchor: string;
  key: string;
  bestPosition: number;
  impressions: number;
};

const PAGE_KEY_STAT_CHUNK = 1000;
const PAGE_WEEKLY_ALSO_KEYS_CAP = 20000;

/**
 * Per-page-URL totals of a window for the given URLs only (clicks,
 * impressions, best daily position, impression-weighted position). URLs
 * Google has no row for are absent.
 */
export async function keyStatsForPageUrls(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageUrls: readonly string[],
): Promise<GscPageKeyStatRow[]> {
  if (propertyIds.length === 0 || pageUrls.length === 0) return [];
  const out: GscPageKeyStatRow[] = [];
  for (let start = 0; start < pageUrls.length; start += PAGE_KEY_STAT_CHUNK) {
    const chunk = pageUrls.slice(start, start + PAGE_KEY_STAT_CHUNK);
    const rows = (await db.execute(sql`
      SELECT
        page_url AS key,
        COALESCE(SUM(clicks), 0)::float8 AS clicks,
        COALESCE(SUM(impressions), 0)::float8 AS impressions,
        MIN(position)::float8 AS "bestPosition",
        (SUM(position::float8 * impressions) FILTER (WHERE impressions > 0)
          / NULLIF(SUM(impressions) FILTER (WHERE impressions > 0), 0))::float8
          AS "impressionPosition"
      FROM gsc_daily_page
      WHERE project_gsc_property_id IN (${sqlList(propertyIds)})
        AND date >= ${startDate}
        AND date <= ${endDate}
        AND page_url IN (${sqlList(chunk)})
      GROUP BY page_url
    `)) as unknown as GscPageKeyStatRow[];
    out.push(...rows);
  }
  return out;
}

/**
 * Best position and impressions per (week, page URL) for the weeks that start
 * on `anchors` (seven days each). Pages in the top ten of the week come back,
 * plus the URLs in `alsoKeys` whatever their position.
 */
export async function weeklyBestPagePositions(
  propertyIds: number[],
  anchors: readonly string[],
  alsoKeys: readonly string[],
): Promise<GscPageWeeklyRow[]> {
  if (propertyIds.length === 0 || anchors.length === 0) return [];
  const sorted = [...anchors].sort();
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const anchorList = sql.join(
    sorted.map((anchor) => sql`${anchor}::date`),
    sql`, `,
  );
  const also = alsoKeys.slice(0, PAGE_WEEKLY_ALSO_KEYS_CAP);
  const rows = (await db.execute(sql`
    SELECT
      a.anchor::text AS anchor,
      p.page_url AS key,
      MIN(p.position)::float8 AS "bestPosition",
      SUM(p.impressions)::float8 AS impressions
    FROM gsc_daily_page p
    JOIN unnest(ARRAY[${anchorList}]) AS a(anchor)
      ON p.date BETWEEN a.anchor AND a.anchor + 6
    WHERE p.project_gsc_property_id IN (${sqlList(propertyIds)})
      AND p.date >= ${first}::date
      AND p.date <= ${last}::date + 6
    GROUP BY a.anchor, p.page_url
    HAVING MIN(p.position) <= 10
      ${also.length > 0 ? sql`OR p.page_url IN (${sqlList(also)})` : sql``}
  `)) as unknown as GscPageWeeklyRow[];
  return rows;
}

/**
 * Latest day each URL shows up in the Search Console data of the properties
 * within the last `DISTINCT_PAGE_URLS_LOOKBACK_DAYS` days before `today`.
 * Older chunks are compressed (segmented by property, not by URL), so the
 * window is kept short.
 */
export async function lastSeenByPageUrls(
  propertyIds: number[],
  urls: string[],
  today: string,
): Promise<Map<string, string>> {
  const since = subtractDaysIso(today, DISTINCT_PAGE_URLS_LOOKBACK_DAYS);
  if (propertyIds.length === 0 || urls.length === 0) return new Map();

  const rows = await db
    .select({
      pageUrl: gscDailyPage.pageUrl,
      lastSeen: sql<string>`max(${gscDailyPage.date})::text`,
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        inArray(gscDailyPage.pageUrl, urls),
        gte(gscDailyPage.date, since),
      ),
    )
    .groupBy(gscDailyPage.pageUrl);

  return new Map(rows.map((row) => [row.pageUrl, row.lastSeen]));
}
