import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";

import type { GscLevel } from "~~/shared/types/gsc";

/**
 * Shape of one row returned by `GscClient.query` — the subset both
 * gsc-incremental.ts and gsc-backfill.ts read off it (`row.keys`, plus the
 * four metric fields) before mapping into a level-specific insert row.
 */
export type GscApiRow = {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/**
 * Row-shaping + upsert dispatch for a single GSC level, moved verbatim from
 * the identical (per-level) `rows.map((row) => ({...}))` +
 * `db.insert(...).onConflictDoUpdate(...)` blocks duplicated across
 * server/workers/processors/gsc-incremental.ts and gsc-backfill.ts. Both
 * processors now share this module rather than each keeping their own copy
 * of the seven-way level switch.
 *
 * gsc-incremental.ts calls this once per GSC API page (unchunked).
 * gsc-backfill.ts calls this once per `chunkRowsForInsert` chunk — chunking
 * operates on the raw API rows before they reach here, so the row-shaping
 * logic is identical either way.
 */
export async function upsertGscLevelRows(
  level: GscLevel,
  projectGscPropertyId: number,
  rows: GscApiRow[],
): Promise<void> {
  switch (level) {
    case "daily":
      return gscDailyRepo.upsertDailyRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_query":
      return gscDailyQueryRepo.upsertDailyQueryRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          query: row.keys?.[1] || "",
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_page":
      return gscDailyPageRepo.upsertDailyPageRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          pageUrl: row.keys?.[1] || "",
          pageId: null,
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_query_page":
      return gscDailyQueryRepo.upsertDailyQueryPageRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          query: row.keys?.[1] || "",
          pageUrl: row.keys?.[2] || "",
          pageId: null,
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_country":
      return gscDailyRepo.upsertDailyCountryRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          country: row.keys?.[1] || "",
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_query_country":
      return gscDailyQueryRepo.upsertDailyQueryCountryRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          query: row.keys?.[1] || "",
          country: row.keys?.[2] || "",
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    case "daily_page_country":
      return gscDailyPageRepo.upsertDailyPageCountryRows(
        rows.map((row) => ({
          projectGscPropertyId,
          date: row.keys?.[0] || "",
          pageUrl: row.keys?.[1] || "",
          pageId: null,
          country: row.keys?.[2] || "",
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        })),
      );

    default:
      // Unreachable for the seven known GscLevel values; both processors
      // validate the level before reaching here.
      return;
  }
}

/**
 * Postgres bind-parameter count per row for each level, moved verbatim from
 * the per-case `chunkRowsForInsert(rows, N)` calls in
 * server/workers/processors/gsc-backfill.ts (one column count per level's
 * insert shape: propertyId + date + metrics, plus query/pageUrl/pageId/
 * country where present).
 */
const PARAMETERS_PER_ROW: Record<GscLevel, number> = {
  daily: 6,
  daily_query: 7,
  daily_page: 8,
  daily_query_page: 9,
  daily_country: 7,
  daily_query_country: 8,
  daily_page_country: 9,
};

export function parametersPerRowForLevel(level: GscLevel): number {
  return PARAMETERS_PER_ROW[level];
}
