import { inArray, sql, type SQL } from "drizzle-orm";

import { db } from "#server/db";
import {
  brandQueryFilter,
  normalizedQuerySql,
  type BrandScope,
} from "#server/repositories/gsc-daily-query.repo";
import { sqlList } from "#server/repositories/sql-list";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";

export type QueryPositionBucket =
  "top3" | "top4to10" | "top11to20" | "top21to50" | "top51plus";

export type QueryPositionBucketRow = {
  bucket: QueryPositionBucket;
  queries: number;
  clicks: number;
  impressions: number;
};

export type QueryOpportunityRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  /** Mean CTR of every query in the same position bucket — the bar this row failed to clear. */
  bucketCtr: number;
};

/**
 * Per-query totals for the window, aggregated IN SQL.
 *
 * Deliberately not built on `aggregatedQueriesByDateRange`: that one caps at
 * 500 rows ordered by clicks, which is right for a list but wrong for a
 * distribution — the cap would describe the strongest 500 queries and call it
 * the project. Everything below rolls the full window up inside Postgres and
 * returns only aggregates, so the row count leaving the database stays small
 * no matter how many queries the property has.
 *
 * Position is impression-weighted, matching every other position average in
 * this codebase; queries with no impressions in the window are excluded
 * because their CTR would be a division by zero, not a zero.
 *
 * `querySource`, when given, restricts the rollup to the query texts that
 * subquery returns. Omitted, nothing changes for the callers that describe
 * the whole property.
 *
 * `brand`, when given, keeps only the brand or the non-brand queries. Each
 * distinct query text is classified once (a subquery), not once per daily row.
 */
function perQueryTotals(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  querySource?: SQL,
  brand?: BrandScope,
  only?: SQL,
) {
  const table = country === "all" ? gscDailyQuery : gscDailyQueryCountry;
  const countryFilter =
    country === "all"
      ? sql``
      : sql` AND ${gscDailyQueryCountry.country} = ${country}`;
  const queryFilter = querySource
    ? sql` AND ${table.query} IN (${querySource})`
    : sql``;

  const brandFilter = brand
    ? sql` AND ${brandQueryFilter(
        sql`${table.query}`,
        sql`
          SELECT DISTINCT ${table.query} AS query
          FROM ${table}
          WHERE ${inArray(table.projectGscPropertyId, propertyIds)}
            AND ${table.date} >= ${startDate}
            AND ${table.date} <= ${endDate}${countryFilter}
        `,
        brand,
      )}`
    : sql``;

  return sql`
    SELECT
      ${table.query} AS query,
      SUM(${table.clicks})::float AS clicks,
      SUM(${table.impressions})::float AS impressions,
      SUM(${table.position} * GREATEST(${table.impressions}, 1))::float
        / NULLIF(SUM(GREATEST(${table.impressions}, 1)), 0) AS position
    FROM ${table}
    WHERE ${inArray(table.projectGscPropertyId, propertyIds)}
      AND ${table.date} >= ${startDate}
      AND ${table.date} <= ${endDate}${countryFilter}${queryFilter}${brandFilter}${only ? sql` AND ${only}` : sql``}
    GROUP BY ${table.query}
    HAVING SUM(${table.impressions}) > 0
  `;
}

const bucketExpression = sql`
  CASE
    WHEN position <= 3 THEN 'top3'
    WHEN position <= 10 THEN 'top4to10'
    WHEN position <= 20 THEN 'top11to20'
    WHEN position <= 50 THEN 'top21to50'
    ELSE 'top51plus'
  END
`;

export async function queryPositionBuckets(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  brand?: BrandScope,
): Promise<QueryPositionBucketRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, country, undefined, brand)})
    SELECT
      ${bucketExpression} AS bucket,
      COUNT(*)::int AS queries,
      SUM(clicks)::float AS clicks,
      SUM(impressions)::float AS impressions
    FROM totals
    WHERE position IS NOT NULL
    GROUP BY 1
  `);

  return rows as unknown as QueryPositionBucketRow[];
}

export type QueryTotalRow = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
};

const KEY_CHUNK = 1000;

/** True for every query text whose normalized form is not in `keys`. */
function notInKeys(
  table: typeof gscDailyQuery | typeof gscDailyQueryCountry,
  keys: readonly string[],
): SQL | undefined {
  if (keys.length === 0) return undefined;
  const parts: SQL[] = [];
  for (let start = 0; start < keys.length; start += KEY_CHUNK) {
    const chunk = keys.slice(start, start + KEY_CHUNK);
    parts.push(
      sql`${normalizedQuerySql(sql`${table.query}`)} NOT IN (${sqlList(chunk)})`,
    );
  }
  return sql.join(parts, sql` AND `);
}

export type ChanceBucketSum = {
  bucket: "top3" | "top4to10";
  total: number;
  count: number;
};

/**
 * Per position bucket (up to 3, 4 to 10): the sum and the count of the CTRs of
 * every query at position 10 or better whose normalized text is not in
 * `excludeKeys`. Two rows at most; the chances compare against their mean.
 */
export async function chanceBucketSums(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  excludeKeys: readonly string[],
  brand?: BrandScope,
): Promise<ChanceBucketSum[]> {
  if (propertyIds.length === 0) return [];
  const table = country === "all" ? gscDailyQuery : gscDailyQueryCountry;
  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, country, undefined, brand, notInKeys(table, excludeKeys))})
    SELECT
      ${bucketExpression} AS bucket,
      SUM(clicks / impressions)::float AS total,
      COUNT(*)::int AS count
    FROM totals
    WHERE position IS NOT NULL AND position <= 10
    GROUP BY 1
  `);
  return (rows as unknown as ChanceBucketSum[]).map((row) => ({
    bucket: row.bucket,
    total: Number(row.total),
    count: Number(row.count),
  }));
}

/**
 * The page-one queries outside `excludeKeys` whose CTR is below the mean of
 * their bucket (`means`, over the merged set), most impressions first, cut at
 * `limit`. The same filter and order as the chances of the Google view.
 */
export async function chanceRowsBelowMean(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  excludeKeys: readonly string[],
  means: { top3: number | null; top4to10: number | null },
  limit: number,
  brand?: BrandScope,
): Promise<QueryTotalRow[]> {
  if (propertyIds.length === 0) return [];
  const table = country === "all" ? gscDailyQuery : gscDailyQueryCountry;
  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, country, undefined, brand, notInKeys(table, excludeKeys))})
    SELECT query, clicks, impressions, position
    FROM totals
    WHERE position IS NOT NULL AND position <= 10
      AND clicks / impressions < CASE
        WHEN position <= 3 THEN ${means.top3 ?? -1}::float
        ELSE ${means.top4to10 ?? -1}::float
      END
    ORDER BY impressions DESC, query COLLATE "C" ASC
    LIMIT ${limit}
  `);
  return (rows as unknown as QueryTotalRow[]).map((row) => ({
    query: row.query,
    clicks: Number(row.clicks),
    impressions: Number(row.impressions),
    position: Number(row.position),
  }));
}

/**
 * Per-query totals of the queries whose normalized text is in `keys`, one row
 * per stored spelling, with the same sums and weighted position as the
 * buckets. Queries without impressions are left out like there.
 */
export async function queryTotalsForKeys(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  keys: readonly string[],
): Promise<QueryTotalRow[]> {
  if (propertyIds.length === 0 || keys.length === 0) return [];
  const table = country === "all" ? gscDailyQuery : gscDailyQueryCountry;
  const out: QueryTotalRow[] = [];
  for (let start = 0; start < keys.length; start += KEY_CHUNK) {
    const chunk = keys.slice(start, start + KEY_CHUNK);
    const only = sql`${normalizedQuerySql(sql`${table.query}`)} IN (${sqlList(chunk)})`;
    const rows = await db.execute(
      perQueryTotals(
        propertyIds,
        startDate,
        endDate,
        country,
        undefined,
        undefined,
        only,
      ),
    );
    out.push(
      ...(rows as unknown as QueryTotalRow[]).map((row) => ({
        query: row.query,
        clicks: Number(row.clicks),
        impressions: Number(row.impressions),
        position: Number(row.position),
      })),
    );
  }
  return out;
}

/**
 * Queries that already rank on page one but convert worse than their peers at
 * the same rank.
 *
 * The comparison is per position bucket, not against one global CTR: a query
 * at rank 9 is not underperforming just because rank-1 queries convert better.
 * The filter runs before the LIMIT, so the long tail — where these actually
 * live — is inside the candidate set rather than cut off by a top-N cap.
 */
export async function queryCtrOpportunities(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  limit: number,
  brand?: BrandScope,
): Promise<QueryOpportunityRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, country, undefined, brand)}),
    scored AS (
      SELECT
        query,
        clicks,
        impressions,
        position,
        clicks / impressions AS ctr,
        ${bucketExpression} AS bucket
      FROM totals
      WHERE position IS NOT NULL AND position <= 10
    ),
    benchmarked AS (
      SELECT *, AVG(ctr) OVER (PARTITION BY bucket) AS bucket_ctr
      FROM scored
    )
    SELECT query, clicks, impressions, ctr, position, bucket_ctr AS "bucketCtr"
    FROM benchmarked
    WHERE ctr < bucket_ctr
    ORDER BY impressions DESC
    LIMIT ${limit}
  `);

  return rows as unknown as QueryOpportunityRow[];
}

export type StrikingDistanceBand = {
  minPosition: number;
  maxPosition: number;
  minImpressions: number;
};

export type StrikingDistanceQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  /** Position of the comparison window; `null` without data there. */
  previousPosition: number | null;
  /** The page with the most impressions; `null` without a query-and-page row. */
  bestPageUrl: string | null;
  bestPageImpressions: number | null;
};

/**
 * EVERY query whose impression-weighted position over the window lies in
 * `[minPosition, maxPosition]`, with its position in the comparison window and
 * its best page, in one statement. All of them, unordered, because the score
 * ranks each query against all the others; the caller sorts and cuts.
 *
 * The band and the impression floor are applied to the AGGREGATED totals, not
 * to the daily rows: a `WHERE position BETWEEN` on the days would drop every
 * day outside the band and bias the average towards it.
 *
 * Comparison window and pages are read for the matches only. The best page is
 * the one with the most impressions, on a tie more clicks, then the smaller
 * URL: a single hit at position 3 does not make a page the one to optimise.
 * `gsc_daily_query_page` has no country, so the best page is for all
 * countries.
 */
export async function strikingDistanceQueries(
  propertyIds: number[],
  window: { startDate: string; endDate: string },
  comparisonWindow: { startDate: string; endDate: string },
  country: string,
  band: StrikingDistanceBand,
  brand?: BrandScope,
): Promise<StrikingDistanceQueryRow[]> {
  if (propertyIds.length === 0) return [];

  const matched = sql`SELECT query FROM matches`;

  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, window.startDate, window.endDate, country, undefined, brand)}),
    matches AS (
      SELECT query, clicks, impressions, position
      FROM totals
      WHERE position >= ${band.minPosition}
        AND position <= ${band.maxPosition}
        AND impressions >= ${band.minImpressions}
    ),
    previous AS (${perQueryTotals(propertyIds, comparisonWindow.startDate, comparisonWindow.endDate, country, matched)}),
    per_page AS (
      SELECT
        ${gscDailyQueryPage.query} AS query,
        ${gscDailyQueryPage.pageUrl} AS page_url,
        SUM(${gscDailyQueryPage.impressions})::float AS impressions,
        SUM(${gscDailyQueryPage.clicks})::float AS clicks
      FROM ${gscDailyQueryPage}
      WHERE ${inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds)}
        AND ${gscDailyQueryPage.date} >= ${window.startDate}
        AND ${gscDailyQueryPage.date} <= ${window.endDate}
        AND ${gscDailyQueryPage.query} IN (${matched})
      GROUP BY ${gscDailyQueryPage.query}, ${gscDailyQueryPage.pageUrl}
    ),
    best AS (
      SELECT DISTINCT ON (query) query, page_url, impressions
      FROM per_page
      ORDER BY query, impressions DESC, clicks DESC, page_url COLLATE "C"
    )
    SELECT
      matches.query,
      matches.clicks,
      matches.impressions,
      matches.position,
      previous.position AS "previousPosition",
      best.page_url AS "bestPageUrl",
      best.impressions AS "bestPageImpressions"
    FROM matches
    LEFT JOIN previous ON previous.query = matches.query
    LEFT JOIN best ON best.query = matches.query
  `);

  return rows as unknown as StrikingDistanceQueryRow[];
}

/** A position range, both edges inclusive and unrounded. */
export type PositionBand = { min: number; max: number };

/**
 * Queries whose impression-weighted position over the window lies in one of
 * the bands, with at least `minImpressions`, most impressions first. One
 * bounded aggregate query: the seed suggestions of keyword research.
 */
export async function queriesInBands(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  bands: PositionBand[],
  minImpressions: number,
  limit: number,
): Promise<{ query: string; impressions: number; position: number }[]> {
  if (propertyIds.length === 0 || bands.length === 0) return [];

  const inBand = sql.join(
    bands.map(
      (band) => sql`(position >= ${band.min} AND position <= ${band.max})`,
    ),
    sql` OR `,
  );
  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, "all")})
    SELECT query, impressions, position
    FROM totals
    WHERE (${inBand}) AND impressions >= ${minImpressions}
    ORDER BY impressions DESC, query ASC
    LIMIT ${limit}
  `);

  return rows as unknown as {
    query: string;
    impressions: number;
    position: number;
  }[];
}

/**
 * Mean CTR (a fraction) of the project's queries at positions 1 to 3 and 4 to
 * 10 over the window: the bar `queryCtrOpportunities` compares a query with.
 * `null` for a bucket without queries.
 */
export async function ctrBucketAverages(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  brand?: BrandScope,
): Promise<{ top3: number | null; top4to10: number | null }> {
  if (propertyIds.length === 0) return { top3: null, top4to10: null };

  const rows = (await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, "all", undefined, brand)})
    SELECT ${bucketExpression} AS bucket, AVG(clicks / impressions)::float AS ctr
    FROM totals
    WHERE position IS NOT NULL AND position <= 10
    GROUP BY 1
  `)) as unknown as { bucket: QueryPositionBucket; ctr: number }[];

  return {
    top3: rows.find((row) => row.bucket === "top3")?.ctr ?? null,
    top4to10: rows.find((row) => row.bucket === "top4to10")?.ctr ?? null,
  };
}
