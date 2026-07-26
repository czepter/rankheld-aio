import { and, eq, gte, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDaily,
  projectGscProperties,
  syncJobs,
} from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";

/**
 * How far back the freshness probe scans `gsc_daily`. `fetched_at` has no index
 * and the table is chunked by `date`, so an unbounded `MAX(fetched_at)` would
 * Append-scan every chunk since the project was created — the pattern that
 * transiently fails with `53200 out_of_memory` (see date-window.ts).
 */
const FRESHNESS_LOOKBACK_DAYS = 30;

export type ProjectSyncStatus = {
  projectId: number;
  /** Attached GSC property URL, or null when the project has no property. */
  gscProperty: string | null;
  /**
   * Null when no GSC property is attached; "not-started" when a property exists
   * but has never recorded a sync. Otherwise the property's last sync status.
   */
  syncStatus: string | null;
  /** Newest of: property sync stamp, completed sync job, fetched GSC row. */
  latestSyncAt: Date | null;
};

function emptyStatus(projectId: number): ProjectSyncStatus {
  return {
    projectId,
    gscProperty: null,
    syncStatus: null,
    latestSyncAt: null,
  };
}

function toDate(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function recordLatest(
  target: Map<number, Date>,
  projectId: number | null | undefined,
  value: Date | string | null | undefined,
) {
  if (typeof projectId !== "number") return;

  const date = toDate(value);
  if (!date) return;

  const current = target.get(projectId);
  if (!current || date > current) target.set(projectId, date);
}

/**
 * Single source of truth for "is this project connected to GSC, and how fresh is
 * its data". Consumed by the project list endpoint and the MCP project tools so
 * an agent and the UI never disagree about sync state.
 */
export async function getProjectSyncStatuses(
  projectIds: number[],
): Promise<Map<number, ProjectSyncStatus>> {
  const statuses = new Map<number, ProjectSyncStatus>(
    projectIds.map((projectId) => [projectId, emptyStatus(projectId)]),
  );
  if (projectIds.length === 0) return statuses;

  const properties = await db
    .select({
      id: projectGscProperties.id,
      projectId: projectGscProperties.projectId,
      propertyUrl: projectGscProperties.propertyUrl,
      lastSyncAt: projectGscProperties.lastSyncAt,
      lastSyncStatus: projectGscProperties.lastSyncStatus,
    })
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.projectId, projectIds));

  const latestSyncAtByProject = new Map<number, Date>();

  for (const property of properties) {
    const status = statuses.get(property.projectId);
    if (!status) continue;

    status.gscProperty = property.propertyUrl;
    status.syncStatus = property.lastSyncStatus ?? "not-started";
    recordLatest(latestSyncAtByProject, property.projectId, property.lastSyncAt);
  }

  const propertyIds = properties.map((property) => property.id);

  if (propertyIds.length > 0) {
    const latestSyncJobRows = await db
      .select({
        projectId: sql<number>`${syncJobs.projectId}`.as("projectId"),
        lastSyncAt: sql<Date | null>`MAX(${syncJobs.completedAt})`.as(
          "lastSyncAt",
        ),
      })
      .from(syncJobs)
      .where(
        and(
          inArray(syncJobs.projectGscPropertyId, propertyIds),
          eq(syncJobs.status, "completed"),
        ),
      )
      .groupBy(sql`${syncJobs.projectId}`);

    for (const row of latestSyncJobRows) {
      recordLatest(latestSyncAtByProject, row.projectId, row.lastSyncAt);
    }

    const cutoff = subtractDaysIso(
      new Date().toISOString().split("T")[0] as string,
      FRESHNESS_LOOKBACK_DAYS,
    );

    const latestFetchRows = await db
      .select({
        projectId: sql<number>`${projectGscProperties.projectId}`.as(
          "projectId",
        ),
        lastFetchedAt: sql<Date | null>`MAX(${gscDaily.fetchedAt})`.as(
          "lastFetchedAt",
        ),
      })
      .from(gscDaily)
      .innerJoin(
        projectGscProperties,
        eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
      )
      .where(
        and(
          inArray(projectGscProperties.id, propertyIds),
          gte(gscDaily.date, cutoff),
        ),
      )
      .groupBy(sql`${projectGscProperties.projectId}`);

    for (const row of latestFetchRows) {
      recordLatest(latestSyncAtByProject, row.projectId, row.lastFetchedAt);
    }
  }

  for (const [projectId, latestSyncAt] of latestSyncAtByProject) {
    const status = statuses.get(projectId);
    if (status) status.latestSyncAt = latestSyncAt;
  }

  return statuses;
}

export async function getProjectSyncStatus(
  projectId: number,
): Promise<ProjectSyncStatus> {
  const statuses = await getProjectSyncStatuses([projectId]);
  return statuses.get(projectId) ?? emptyStatus(projectId);
}
