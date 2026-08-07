import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { unassignedKeywordDaily } from "#server/db/schema.postgres";

export type UnassignedKeywordDailyUpsertRow =
  typeof unassignedKeywordDaily.$inferInsert;

export type UnassignedKeywordSumRow = {
  clicks: number;
  impressions: number;
};

/**
 * FIXED (spec 6.3 finding 4) — the same defect as finding 1 in
 * gsc-daily.repo.ts#sumMetricsByPropertyIds, in a file that finding missed.
 * `clicks`/`impressions` are `integer` columns, but `SUM()` over an integer in
 * Postgres returns `bigint`, and postgres-js maps a bigint to a STRING. So
 * every aggregate below handed back `"8"` where the row types said `number`,
 * while `COALESCE(..., 0)` on an empty window handed back a numeric `0` — the
 * same field with two types, decided by whether any rows existed.
 *
 * `dailyClicksTrendByDateRange` is where it reached the user: its rows go
 * straight into `aggregateProjectQueryDetail`'s trend buckets uncoerced, so
 * GET /api/projects/:cuid/queries/:query returned `trend: [{clicks: "8"}]` for
 * the unassigned-keyword bucket. Frontend arithmetic on that concatenates, and
 * `existing.clicks += clicks` inside the aggregator would too the moment two
 * rows shared a date. The other three had callers coercing with
 * `toNumber(...)`/`Number(...)` — which is the tell, not the fix: those
 * coercions exist only because this boundary was wrong.
 *
 * `.mapWith(Number)` normalizes at the boundary where the driver's
 * representation is the only thing wrong, and the row types tighten from
 * `unknown` to `number`, so the next caller gets a compile error instead of a
 * silent string.
 */

/**
 * Summed clicks/impressions from `unassigned_keyword_daily` for the given
 * properties, date range and country (the "anonymized" query bucket GSC
 * reports without a query string attached). Consumed by
 * server/services/performance/overview.ts's `anonymizedQueryClicks` field.
 */
export async function sumByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordSumRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const [row] = await db
    .select({
      clicks:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`.mapWith(
          Number,
        ),
      impressions:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`.mapWith(
          Number,
        ),
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .execute();

  return row;
}

export type UnassignedKeywordDailyClicksTrendRow = {
  date: string;
  clicks: number;
};

/**
 * Per-day clicks total from `unassigned_keyword_daily` over a date range —
 * consumed by server/api/projects/[cuid]/queries/[query].get.ts's
 * unassigned-keyword branch trend (current + comparison window). Unlike
 * `dailyMetricsTrendByDateRange`, this caller has no use for impressions, so
 * it stays a narrower SELECT rather than the endpoint discarding an unused
 * column.
 */
export async function dailyClicksTrendByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordDailyClicksTrendRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      date: sql<string>`${unassignedKeywordDaily.date}`,
      clicks: sql<number>`SUM(${unassignedKeywordDaily.clicks})`.mapWith(
        Number,
      ),
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute();
}

export type UnassignedKeywordDailyMetricsTrendRow = {
  date: string;
  clicks: number;
  impressions: number;
  position: null;
};

/**
 * Per-day clicks/impressions totals (with a constant `null` position — GSC
 * never reports a ranking position for the unassigned bucket) from
 * `unassigned_keyword_daily` over a date range — consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts for both the
 * selected day (`startDate === endDate`) and the 7-day baseline window.
 */
export async function dailyMetricsTrendByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordDailyMetricsTrendRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      date: sql<string>`${unassignedKeywordDaily.date}`,
      clicks:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`.mapWith(
          Number,
        ),
      impressions:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`.mapWith(
          Number,
        ),
      position: sql<null>`NULL`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute()) as UnassignedKeywordDailyMetricsTrendRow[];
}

export type UnassignedKeywordSumWithSeenRangeRow = {
  clicks: number;
  impressions: number;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

/**
 * Same aggregation as `sumByDateRange`, plus the earliest/latest `date`
 * seen in the window — consumed by
 * server/api/projects/[cuid]/queries.get.ts's synthetic unassigned-keyword
 * row (`firstSeenDate`/`lastSeenDate` fall back to this when the project has
 * no `keyword_queries` row for the unassigned bucket yet). Kept as a
 * separate method from `sumByDateRange` rather than widening that one's
 * return shape, since `sumByDateRange`'s existing callers (the overview
 * service) only read `clicks`/`impressions` and its committed
 * characterization snapshot should not need to move for an unrelated
 * caller's extra columns.
 */
export async function sumWithSeenRangeByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordSumWithSeenRangeRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const [row] = await db
    .select({
      clicks:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`.mapWith(
          Number,
        ),
      impressions:
        sql<number>`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`.mapWith(
          Number,
        ),
      firstSeenDate: sql<string | null>`MIN(${unassignedKeywordDaily.date})`,
      lastSeenDate: sql<string | null>`MAX(${unassignedKeywordDaily.date})`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .execute();

  return row;
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The three functions
 * below back server/workers/processors/unassigned-keyword-derive.ts and
 * t2-derive.ts.
 */

const UNASSIGNED_KEYWORD_DAILY_INSERT_CHUNK_SIZE = 5_000;

/**
 * Delete `unassigned_keyword_daily` rows for a project, scoped to the given
 * property ids and an optional date range — moved verbatim from
 * `deleteExistingRows`'s `unassignedKeywordDaily` half in
 * unassigned-keyword-derive.ts. `startDate` is mandatory: its only caller
 * (`deriveUnassignedKeywords`) always resolves a default lower bound
 * (`defaultStartDate()`, 90 days) before calling in when none is supplied,
 * so an optional `startDate` here was dead flexibility a future caller
 * could accidentally regress into an unbounded delete across every
 * hypertable chunk. `endDate` stays optional -- "no endDate == unbounded
 * upper" is a real, exercised shape (see that processor), not dead code.
 */
export async function deleteInRange(
  projectId: number,
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<void> {
  const predicates = [
    eq(unassignedKeywordDaily.projectId, projectId),
    inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
    gte(unassignedKeywordDaily.date, startDate),
  ];
  if (endDate) predicates.push(lte(unassignedKeywordDaily.date, endDate));

  await db
    .delete(unassignedKeywordDaily)
    .where(and(...predicates))
    .execute();
}

/**
 * Chunked upsert (5,000 rows/statement) on the
 * `(projectGscPropertyId, date, country)` conflict target — moved verbatim
 * from `insertDailyRows` in unassigned-keyword-derive.ts.
 */
export async function upsertMany(
  rows: UnassignedKeywordDailyUpsertRow[],
): Promise<void> {
  for (
    let index = 0;
    index < rows.length;
    index += UNASSIGNED_KEYWORD_DAILY_INSERT_CHUNK_SIZE
  ) {
    const rowChunk = rows.slice(
      index,
      index + UNASSIGNED_KEYWORD_DAILY_INSERT_CHUNK_SIZE,
    );
    await db
      .insert(unassignedKeywordDaily)
      .values(rowChunk)
      .onConflictDoUpdate({
        target: [
          unassignedKeywordDaily.projectGscPropertyId,
          unassignedKeywordDaily.date,
          unassignedKeywordDaily.country,
        ],
        set: {
          projectId: sql.raw(`EXCLUDED.project_id`),
          clicks: sql.raw(`EXCLUDED.clicks`),
          impressions: sql.raw(`EXCLUDED.impressions`),
          ctr: sql.raw(`EXCLUDED.ctr`),
          position: sql.raw(`EXCLUDED.position`),
          calculatedAt: sql`now()`,
        },
      })
      .execute();
  }
}

/**
 * Raw (ungrouped) daily clicks for the project-wide "all" unassigned bucket
 * — the t2-derive volatility input series for the synthetic unassigned
 * query row. Moved verbatim from `getUnassignedQueryDailyValues` in
 * t2-derive.ts. Unlike every other method in this file, this is scoped by
 * `projectId` directly rather than a property-id list, matching the
 * original inline query exactly.
 */
export async function clicksSeriesForProject(
  projectId: number,
  country: string,
  startDate: string,
  endDate: string,
): Promise<number[]> {
  const result = await db
    .select({ clicks: unassignedKeywordDaily.clicks })
    .from(unassignedKeywordDaily)
    .where(
      and(
        eq(unassignedKeywordDaily.projectId, projectId),
        eq(unassignedKeywordDaily.country, country),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
      ),
    )
    .orderBy(unassignedKeywordDaily.date);

  return result.map((r) => r.clicks);
}
