import { eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";
import type { GscLevel } from "~~/shared/types/gsc";

/**
 * Split out of server/utils/project-gsc-sync.ts (server/utils db-import
 * cleanup). Holds the one query in that module that spans all seven GSC
 * level hypertables — it doesn't fit any single per-table repository, so it
 * gets its own file rather than being duplicated into each of
 * gsc-daily.repo.ts / a hypothetical gsc-daily-query.repo.ts etc.
 *
 * Table order is significant: `getProjectGscSyncOverview` returns
 * `backfill.levels` in this exact order, and a characterization test asserts
 * `levels[0].level === "daily"`. Keep it identical to the original
 * `GSC_LEVEL_TABLES` array.
 */
const GSC_LEVEL_TABLES = [
  { level: "daily", table: gscDaily },
  { level: "daily_query", table: gscDailyQuery },
  { level: "daily_page", table: gscDailyPage },
  { level: "daily_query_page", table: gscDailyQueryPage },
  { level: "daily_country", table: gscDailyCountry },
  { level: "daily_query_country", table: gscDailyQueryCountry },
  { level: "daily_page_country", table: gscDailyPageCountry },
] as const;

export type LevelCoverageRow = {
  level: GscLevel;
  rowsSynced: number;
  firstDate: string | null;
  lastDate: string | null;
};

/**
 * Row count + first/last synced date per GSC level for a property. Moved
 * verbatim from `getBackfillCoverage` in server/utils/project-gsc-sync.ts —
 * same per-level `count(*)`/`min(date)`/`max(date)` query, same table order.
 * Label/status/percent enrichment stays in the service layer (presentation,
 * not a query concern).
 */
export async function backfillCoverageByProperty(
  projectGscPropertyId: number,
): Promise<LevelCoverageRow[]> {
  const levels: LevelCoverageRow[] = [];

  for (const levelTable of GSC_LEVEL_TABLES) {
    const [coverage] = await db
      .select({
        rowsSynced: sql<number>`count(*)`.mapWith(Number),
        firstDate: sql<string | null>`min(${levelTable.table.date})`,
        lastDate: sql<string | null>`max(${levelTable.table.date})`,
      })
      .from(levelTable.table)
      .where(eq(levelTable.table.projectGscPropertyId, projectGscPropertyId))
      .execute();

    levels.push({
      level: levelTable.level,
      rowsSynced: coverage?.rowsSynced ?? 0,
      firstDate: coverage?.firstDate ?? null,
      lastDate: coverage?.lastDate ?? null,
    });
  }

  return levels;
}
