import { inArray, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import { db } from "#server/db";

/**
 * "What moved" for one detail level: both windows aggregated, full-joined on
 * the item (query text or page URL), ordered by the click difference. One SQL
 * statement per call (RANKH-62).
 */

export type GscChangeSqlRow = {
  bucket: "gained" | "lost";
  item: string;
  /** Highest linked page id of the item; only selected for pages. */
  pageId: number | null;
  clicksNow: number;
  clicksBefore: number;
  impressionsNow: number;
  impressionsBefore: number;
  positionNow: number | null;
  positionBefore: number | null;
  /** In one window only. */
  state: "new" | "dropped" | "existing";
};

export type GscChangeWindow = { startDate: string; endDate: string };

export type GscChangesSource = {
  table: PgTable;
  property: PgColumn;
  date: PgColumn;
  item: PgColumn;
  clicks: PgColumn;
  impressions: PgColumn;
  position: PgColumn;
  /** Set for the country level together with `country`. */
  countryColumn?: PgColumn;
  country: string;
  /** Selects `MAX(page_id)` per item, for the page level. */
  pageId?: PgColumn;
  /**
   * Narrows the items of a window, e.g. to the brand queries. Gets the
   * distinct items of that window (one column named `query`) so the filter
   * can classify each text once instead of once per daily row.
   */
  itemFilter?: (distinctItems: SQL) => SQL;
};

function windowCte(
  source: GscChangesSource,
  propertyIds: number[],
  window: GscChangeWindow,
  /** Narrows the rows to the items a caller names. */
  only?: SQL,
): SQL {
  const countryFilter =
    source.countryColumn && source.country !== "all"
      ? sql` AND ${source.countryColumn} = ${source.country}`
      : sql``;
  const pageId = source.pageId
    ? sql`, MAX(${source.pageId}) AS page_id`
    : sql`, NULL::int AS page_id`;
  const itemFilter = source.itemFilter
    ? sql` AND ${source.itemFilter(sql`
        SELECT DISTINCT ${source.item} AS query
        FROM ${source.table}
        WHERE ${inArray(source.property, propertyIds)}
          AND ${source.date} >= ${window.startDate}
          AND ${source.date} <= ${window.endDate}${countryFilter}
      `)}`
    : sql``;

  return sql`
    SELECT
      ${source.item} AS item,
      SUM(${source.clicks})::float AS clicks,
      SUM(${source.impressions})::float AS impressions,
      SUM(${source.position} * GREATEST(${source.impressions}, 1))::float
        / NULLIF(SUM(GREATEST(${source.impressions}, 1)), 0) AS position${pageId}
    FROM ${source.table}
    WHERE ${inArray(source.property, propertyIds)}
      AND ${source.date} >= ${window.startDate}
      AND ${source.date} <= ${window.endDate}${countryFilter}${itemFilter}${only ? sql` AND ${only}` : sql``}
    GROUP BY ${source.item}
  `;
}

export type GscItemStatRow = {
  item: string;
  /** Highest linked page id of the item; only selected for pages. */
  pageId: number | null;
  clicks: number;
  impressions: number;
  position: number | null;
};

/**
 * The per-item figures `biggestChanges` ranks (same sums, same weighted
 * position), for the items `only` selects. Lets a caller put the figures of
 * another source next to the Google ones for exactly those items.
 */
export async function itemStats(
  source: GscChangesSource,
  propertyIds: number[],
  window: GscChangeWindow,
  only: SQL,
): Promise<GscItemStatRow[]> {
  if (propertyIds.length === 0) return [];
  const rows = (await db.execute(
    windowCte(source, propertyIds, window, only),
  )) as unknown as Array<{
    item: string;
    page_id: number | null;
    clicks: number;
    impressions: number;
    position: number | null;
  }>;
  return rows.map((row) => ({
    item: row.item,
    pageId: row.page_id === null ? null : Number(row.page_id),
    clicks: Number(row.clicks),
    impressions: Number(row.impressions),
    position: row.position === null ? null : Number(row.position),
  }));
}

export async function biggestChanges(
  source: GscChangesSource,
  propertyIds: number[],
  current: GscChangeWindow,
  previous: GscChangeWindow,
  limit: number,
): Promise<GscChangeSqlRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db.execute(sql`
    WITH cur AS (${windowCte(source, propertyIds, current)}),
    prev AS (${windowCte(source, propertyIds, previous)}),
    joined AS (
      SELECT
        COALESCE(cur.item, prev.item) AS item,
        COALESCE(cur.page_id, prev.page_id) AS page_id,
        COALESCE(cur.clicks, 0) AS clicks_now,
        COALESCE(prev.clicks, 0) AS clicks_before,
        COALESCE(cur.impressions, 0) AS impressions_now,
        COALESCE(prev.impressions, 0) AS impressions_before,
        cur.position AS position_now,
        prev.position AS position_before,
        CASE
          WHEN prev.item IS NULL THEN 'new'
          WHEN cur.item IS NULL THEN 'dropped'
          ELSE 'existing'
        END AS state
      FROM cur FULL JOIN prev ON cur.item = prev.item
    ),
    diffs AS (
      SELECT
        *,
        clicks_now - clicks_before AS clicks_diff,
        impressions_now - impressions_before AS impressions_diff
      FROM joined
    )
    (
      SELECT 'gained' AS bucket, item, page_id AS "pageId",
        clicks_now AS "clicksNow", clicks_before AS "clicksBefore",
        impressions_now AS "impressionsNow", impressions_before AS "impressionsBefore",
        position_now AS "positionNow", position_before AS "positionBefore", state
      FROM diffs
      WHERE clicks_diff > 0
      ORDER BY clicks_diff DESC, impressions_diff DESC, item ASC
      LIMIT ${limit}
    )
    UNION ALL
    (
      SELECT 'lost' AS bucket, item, page_id AS "pageId",
        clicks_now AS "clicksNow", clicks_before AS "clicksBefore",
        impressions_now AS "impressionsNow", impressions_before AS "impressionsBefore",
        position_now AS "positionNow", position_before AS "positionBefore", state
      FROM diffs
      WHERE clicks_diff < 0
      ORDER BY clicks_diff ASC, impressions_diff ASC, item ASC
      LIMIT ${limit}
    )
  `);

  return (rows as unknown as GscChangeSqlRow[]).map((row) => ({
    ...row,
    pageId: row.pageId === null ? null : Number(row.pageId),
    clicksNow: Number(row.clicksNow),
    clicksBefore: Number(row.clicksBefore),
    impressionsNow: Number(row.impressionsNow),
    impressionsBefore: Number(row.impressionsBefore),
    positionNow: row.positionNow === null ? null : Number(row.positionNow),
    positionBefore:
      row.positionBefore === null ? null : Number(row.positionBefore),
  }));
}
