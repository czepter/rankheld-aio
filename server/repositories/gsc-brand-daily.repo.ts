import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscBrandDaily,
  gscBrandRollupState,
  gscDaily,
  gscDailyCountry,
} from "#server/db/schema.postgres";
import { classifiedQueriesSql } from "#server/repositories/gsc-daily-query.repo";
import type { BrandMatchSpec } from "~~/shared/utils/brand-match";

/**
 * The brand / non-brand rollup (`gsc_brand_daily`, RANKH-62) and its state.
 *
 * Rows are written by the `brand-rollup` job only: month by month for a full
 * rebuild, or for the dates a sync touched. Charts read them with
 * `rules_hash` equal to the current rules, so a half-rebuilt table never shows
 * a mix of two rule sets.
 */

export type RollupState = {
  rulesHash: string;
  status: "building" | "ready";
  /** While building: last day of the last finished month (resume point). */
  builtThrough: string | null;
};

export async function findRollupState(
  propertyId: number,
): Promise<RollupState | null> {
  const [row] = await db
    .select({
      rulesHash: gscBrandRollupState.rulesHash,
      status: gscBrandRollupState.status,
      builtThrough: gscBrandRollupState.builtThrough,
    })
    .from(gscBrandRollupState)
    .where(eq(gscBrandRollupState.projectGscPropertyId, propertyId))
    .limit(1);
  return row ?? null;
}

export async function saveRollupState(
  propertyId: number,
  state: RollupState,
): Promise<void> {
  await db
    .insert(gscBrandRollupState)
    .values({
      projectGscPropertyId: propertyId,
      rulesHash: state.rulesHash,
      status: state.status,
      builtThrough: state.builtThrough,
    })
    .onConflictDoUpdate({
      target: gscBrandRollupState.projectGscPropertyId,
      set: {
        rulesHash: state.rulesHash,
        status: state.status,
        builtThrough: state.builtThrough,
        updatedAt: new Date(),
      },
    });
}

/** Removes the rollup of a property: its rows and its state. */
export async function clearRollup(propertyId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(gscBrandRollupState)
      .where(eq(gscBrandRollupState.projectGscPropertyId, propertyId));
    await tx
      .delete(gscBrandDaily)
      .where(eq(gscBrandDaily.projectGscPropertyId, propertyId));
  });
}

/** Removes every rollup row computed with other rules than `currentHash`. */
export async function deleteRowsNotMatchingHash(
  propertyId: number,
  currentHash: string,
): Promise<void> {
  await db
    .delete(gscBrandDaily)
    .where(
      and(
        eq(gscBrandDaily.projectGscPropertyId, propertyId),
        ne(gscBrandDaily.rulesHash, currentHash),
      ),
    );
}

/**
 * First and last day with query-level data (`gsc_daily_query` or
 * `gsc_daily_query_country`: a backfill may have written only one of them so
 * far), or null without any.
 */
export async function queryLevelDateBounds(
  propertyId: number,
): Promise<{ first: string; last: string } | null> {
  const rows = (await db.execute(sql`
    SELECT MIN(b.first)::text AS first, MAX(b.last)::text AS last
    FROM (
      SELECT MIN(date) AS first, MAX(date) AS last
      FROM gsc_daily_query
      WHERE project_gsc_property_id = ${propertyId}
      UNION ALL
      SELECT MIN(date), MAX(date)
      FROM gsc_daily_query_country
      WHERE project_gsc_property_id = ${propertyId}
    ) b
  `)) as unknown as { first: string | null; last: string | null }[];
  const row = rows[0];
  return row?.first && row.last ? { first: row.first, last: row.last } : null;
}

/**
 * Recomputes the rollup rows of `[startDate, endDate]` (inclusive) for one
 * property: deletes the range, then fills `all` from `gsc_daily_query` and
 * every country from `gsc_daily_query_country`. One transaction, so a reader
 * sees the old or the new range, never half.
 *
 * Each query text is classified once (DISTINCT CTE), not once per daily row.
 * Queries Google hides are not in these tables and therefore in neither
 * segment.
 */
export async function rebuildRange(
  propertyId: number,
  spec: BrandMatchSpec,
  rulesHash: string,
  startDate: string,
  endDate: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(gscBrandDaily)
      .where(
        and(
          eq(gscBrandDaily.projectGscPropertyId, propertyId),
          gte(gscBrandDaily.date, startDate),
          lte(gscBrandDaily.date, endDate),
        ),
      );

    await tx.execute(sql`
      WITH classified AS (${classifiedQueriesSql(
        sql`
          SELECT DISTINCT query FROM gsc_daily_query
          WHERE project_gsc_property_id = ${propertyId}
            AND date >= ${startDate}::date AND date <= ${endDate}::date
        `,
        spec,
      )})
      INSERT INTO gsc_brand_daily (
        project_gsc_property_id, date, country, segment,
        clicks, impressions, position_weight, rules_hash
      )
      SELECT
        q.project_gsc_property_id,
        q.date,
        'all',
        CASE WHEN c.is_brand THEN 'brand' ELSE 'non_brand' END,
        SUM(q.clicks)::int,
        SUM(q.impressions)::int,
        SUM(q.position * q.impressions)::float8,
        ${rulesHash}
      FROM gsc_daily_query q
      JOIN classified c ON c.query = q.query
      WHERE q.project_gsc_property_id = ${propertyId}
        AND q.date >= ${startDate}::date AND q.date <= ${endDate}::date
      GROUP BY q.project_gsc_property_id, q.date, c.is_brand
    `);

    await tx.execute(sql`
      WITH classified AS (${classifiedQueriesSql(
        sql`
          SELECT DISTINCT query FROM gsc_daily_query_country
          WHERE project_gsc_property_id = ${propertyId}
            AND date >= ${startDate}::date AND date <= ${endDate}::date
        `,
        spec,
      )})
      INSERT INTO gsc_brand_daily (
        project_gsc_property_id, date, country, segment,
        clicks, impressions, position_weight, rules_hash
      )
      SELECT
        q.project_gsc_property_id,
        q.date,
        q.country,
        CASE WHEN c.is_brand THEN 'brand' ELSE 'non_brand' END,
        SUM(q.clicks)::int,
        SUM(q.impressions)::int,
        SUM(q.position * q.impressions)::float8,
        ${rulesHash}
      FROM gsc_daily_query_country q
      JOIN classified c ON c.query = q.query
      WHERE q.project_gsc_property_id = ${propertyId}
        AND q.date >= ${startDate}::date AND q.date <= ${endDate}::date
      GROUP BY q.project_gsc_property_id, q.date, q.country, c.is_brand
    `);
  });
}

export type BrandDailyRow = {
  date: string;
  segment: "brand" | "non_brand";
  clicks: number;
  impressions: number;
  positionWeight: number;
};

export async function listBrandDaily(
  propertyId: number,
  country: string,
  startDate: string,
  endDate: string,
  rulesHash: string,
): Promise<BrandDailyRow[]> {
  return db
    .select({
      date: gscBrandDaily.date,
      segment: gscBrandDaily.segment,
      clicks: gscBrandDaily.clicks,
      impressions: gscBrandDaily.impressions,
      positionWeight: gscBrandDaily.positionWeight,
    })
    .from(gscBrandDaily)
    .where(
      and(
        eq(gscBrandDaily.projectGscPropertyId, propertyId),
        eq(gscBrandDaily.country, country),
        eq(gscBrandDaily.rulesHash, rulesHash),
        gte(gscBrandDaily.date, startDate),
        lte(gscBrandDaily.date, endDate),
      ),
    )
    .orderBy(asc(gscBrandDaily.date));
}

export type UnsplitDailyRow = {
  date: string;
  clicks: number;
  impressions: number;
};

/**
 * The property's own daily totals (`gsc_daily`, or `gsc_daily_country` for one
 * country): the unsplit series and the property total shown next to the split.
 */
export async function listUnsplitDaily(
  propertyId: number,
  country: string,
  startDate: string,
  endDate: string,
): Promise<UnsplitDailyRow[]> {
  if (country === "all") {
    return db
      .select({
        date: gscDaily.date,
        clicks: gscDaily.clicks,
        impressions: gscDaily.impressions,
      })
      .from(gscDaily)
      .where(
        and(
          eq(gscDaily.projectGscPropertyId, propertyId),
          gte(gscDaily.date, startDate),
          lte(gscDaily.date, endDate),
        ),
      )
      .orderBy(asc(gscDaily.date));
  }

  return db
    .select({
      date: gscDailyCountry.date,
      clicks: gscDailyCountry.clicks,
      impressions: gscDailyCountry.impressions,
    })
    .from(gscDailyCountry)
    .where(
      and(
        eq(gscDailyCountry.projectGscPropertyId, propertyId),
        eq(gscDailyCountry.country, country),
        gte(gscDailyCountry.date, startDate),
        lte(gscDailyCountry.date, endDate),
      ),
    )
    .orderBy(asc(gscDailyCountry.date));
}
