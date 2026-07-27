import { and, eq, gte, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { gscDaily, projectGscProperties } from "#server/db/schema.postgres";

export type LatestFetchedRow = {
  projectId: number;
  lastFetchedAt: Date | null;
};

export type ProjectMetricsTotalsRow = {
  projectId: number;
  clicks: number | string;
  impressions: number | string;
  positionTotal: number;
  positionCount: number;
};

/**
 * Newest `fetched_at` per project among `gsc_daily` rows for the given
 * properties, joined via `project_gsc_properties`.
 *
 * `sinceIsoDate` is a mandatory lower bound on `gsc_daily.date`, NOT an
 * optimization to drop later. `gsc_daily` is a TimescaleDB hypertable chunked
 * by `date`; an unbounded `MAX(fetched_at)` Append-scans every chunk since
 * the project's first sync, and that scan pattern is what transiently fails
 * with `53200 out_of_memory` (see server/utils/date-window.ts). Callers pass
 * a bound produced by `subtractDaysIso`.
 *
 * Same timezone hazard as sync-job.repo.ts: `MAX(${gscDaily.fetchedAt})`
 * returns a naive `timestamp without time zone` STRING over the wire, which
 * `new Date(...)` would parse in host-local time and disagree with the typed
 * `project_gsc_properties.last_sync_at` column (parsed as UTC). Routing the
 * aggregate through `.mapWith(gscDaily.fetchedAt)` reuses Drizzle's own
 * `PgTimestamp#mapFromDriverValue` decoder for that column, so the aggregate
 * and the typed column always describe the same instant.
 */
export async function latestFetchedAtByPropertyIds(
  propertyIds: number[],
  sinceIsoDate: string,
): Promise<LatestFetchedRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      projectId: sql<number>`${projectGscProperties.projectId}`.as(
        "projectId",
      ),
      lastFetchedAt: sql<Date | null>`MAX(${gscDaily.fetchedAt})`
        .mapWith(gscDaily.fetchedAt)
        .as("lastFetchedAt"),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
    )
    .where(
      and(
        inArray(projectGscProperties.id, propertyIds),
        gte(gscDaily.date, sinceIsoDate),
      ),
    )
    .groupBy(sql`${projectGscProperties.projectId}`);
}

/**
 * Per-project totals (clicks, impressions, summed position + row count) over
 * `gsc_daily` rows for the given properties, bounded by `sinceIsoDate` for the
 * same hypertable-chunk-scan reason as `latestFetchedAtByPropertyIds`.
 *
 * `SUM(${gscDaily.clicks})` / `SUM(${gscDaily.impressions})` come back over
 * the wire as bigint, which postgres-js maps to a STRING (not a number) —
 * left un-normalized deliberately: `server/api/projects/index.get.ts`'s
 * committed characterization snapshot freezes `clicks`/`impressions` as
 * strings for a project with any `gsc_daily` rows, and as numeric `0` when a
 * project has none (the `COALESCE(..., 0)` case, or no rows at all). Do not
 * add `.mapWith`/`Number(...)` here — that would silently change the wire
 * contract.
 */
export async function sumMetricsByPropertyIds(
  propertyIds: number[],
  sinceIsoDate: string,
): Promise<ProjectMetricsTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      projectId: sql<number>`${projectGscProperties.projectId}`.as(
        "projectId",
      ),
      clicks: sql<number | string>`COALESCE(SUM(${gscDaily.clicks}), 0)`,
      impressions: sql<number | string>`COALESCE(SUM(${gscDaily.impressions}), 0)`,
      positionTotal: sql<number>`COALESCE(SUM(${gscDaily.position}), 0)`,
      positionCount: sql<number>`COUNT(*)`,
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
    )
    .where(
      and(
        inArray(projectGscProperties.id, propertyIds),
        gte(gscDaily.date, sinceIsoDate),
      ),
    )
    .groupBy(sql`${projectGscProperties.projectId}`);
}
