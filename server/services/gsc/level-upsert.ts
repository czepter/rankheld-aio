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

export const POSTGRES_INSERT_PARAMETER_BUDGET = 60_000;

/**
 * Splits a batch of rows into chunks whose total Postgres bind parameters
 * stay within `POSTGRES_INSERT_PARAMETER_BUDGET` (60,000 — safely below
 * Postgres's 65,534 bind-parameter limit per statement).
 */
export function chunkRowsForInsert<T>(
  rows: T[],
  parametersPerRow: number,
): T[][] {
  if (parametersPerRow < 1) {
    throw new Error("parametersPerRow must be greater than 0");
  }

  const maxRowsPerInsert = Math.max(
    1,
    Math.floor(POSTGRES_INSERT_PARAMETER_BUDGET / parametersPerRow),
  );
  const chunks: T[][] = [];

  for (let index = 0; index < rows.length; index += maxRowsPerInsert) {
    chunks.push(rows.slice(index, index + maxRowsPerInsert));
  }

  return chunks;
}

/**
 * Row-shaping + chunked upsert dispatch for a single GSC level, shared by
 * both `gsc-incremental.ts` and `gsc-backfill.ts`.
 *
 * Rows are chunked centrally via `chunkRowsForInsert` so a full 25,000-row
 * Search Console API page never exceeds Postgres's 65,534 bind-parameter
 * limit regardless of which caller invokes this function.
 */
export async function upsertGscLevelRows(
  level: GscLevel,
  projectGscPropertyId: number,
  rows: GscApiRow[],
): Promise<void> {
  if (rows.length === 0) return;

  const chunks = chunkRowsForInsert(rows, parametersPerRowForLevel(level));

  for (const chunk of chunks) {
    await upsertGscLevelChunk(level, projectGscPropertyId, chunk);
  }
}

async function upsertGscLevelChunk(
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
