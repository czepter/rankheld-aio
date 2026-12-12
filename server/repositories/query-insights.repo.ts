import { inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  brandQueryFilter,
  type BrandScope,
} from "#server/repositories/gsc-daily-query.repo";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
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
 * `queryTexts`, when given, restricts the rollup to those exact query texts.
 * Omitted, nothing changes for the callers that describe the whole property.
 *
 * `brand`, when given, keeps only the brand or the non-brand queries. Each
 * distinct query text is classified once (a subquery), not once per daily row.
 */
function perQueryTotals(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  queryTexts?: string[],
  brand?: BrandScope,
) {
  const table = country === "all" ? gscDailyQuery : gscDailyQueryCountry;
  const countryFilter =
    country === "all"
      ? sql``
      : sql` AND ${gscDailyQueryCountry.country} = ${country}`;
  const queryFilter =
    queryTexts && queryTexts.length > 0
      ? sql` AND ${inArray(table.query, queryTexts)}`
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
      AND ${table.date} <= ${endDate}${countryFilter}${queryFilter}${brandFilter}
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
  limit: number;
};

export type StrikingDistanceQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  /** Queries inside the band before the LIMIT, repeated on every row. */
  totalMatches: number;
};

/**
 * Queries whose impression-weighted position over the whole window lies in
 * `[minPosition, maxPosition]`, most impressions first.
 *
 * The band and the impression floor are applied to the AGGREGATED totals, not
 * to the daily rows: a `WHERE position BETWEEN` on the days would drop every
 * day outside the band and bias the average towards it. `query ASC` makes the
 * order stable when two queries have the same impressions, so the LIMIT cut is
 * deterministic.
 */
export async function strikingDistanceQueries(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  band: StrikingDistanceBand,
  brand?: BrandScope,
): Promise<StrikingDistanceQueryRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(propertyIds, startDate, endDate, country, undefined, brand)})
    SELECT
      query,
      clicks,
      impressions,
      position,
      COUNT(*) OVER()::int AS "totalMatches"
    FROM totals
    WHERE position >= ${band.minPosition}
      AND position <= ${band.maxPosition}
      AND impressions >= ${band.minImpressions}
    ORDER BY impressions DESC, query ASC
    LIMIT ${band.limit}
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
    bands.map((band) => sql`(position >= ${band.min} AND position <= ${band.max})`),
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
 * The same impression-weighted position per query as the position
 * distribution uses, for a fixed set of query texts — the comparison window of
 * the striking-distance trend. `[]` without querying for an empty list.
 */
export async function weightedPositionsForQueries(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  queryTexts: string[],
): Promise<{ query: string; position: number }[]> {
  if (propertyIds.length === 0 || queryTexts.length === 0) return [];

  const rows = await db.execute(sql`
    WITH totals AS (${perQueryTotals(
      propertyIds,
      startDate,
      endDate,
      country,
      queryTexts,
    )})
    SELECT query, position
    FROM totals
    WHERE position IS NOT NULL
  `);

  return rows as unknown as { query: string; position: number }[];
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
