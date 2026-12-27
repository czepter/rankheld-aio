import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as syncJobRepo from "#server/repositories/sync-job.repo";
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

/**
 * Normalizes a possibly-decoded timestamp to a valid `Date`, or `null`.
 * `.mapWith` can decode a Postgres `timestamp 'infinity'` (or any other
 * unparseable value) into an `Invalid Date`, which is truthy — callers must
 * not store it as-is, or a later `.toISOString()` throws a `RangeError`.
 */
export function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * "Newest wins" merge, kept as a small pure helper so it can be reasoned about
 * without a database: folds a batch of (projectId, timestamp) pairs into the
 * running latest-per-project map.
 */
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

export type ProjectSyncStatusOptions = {
  /**
   * Optional runner wrapping the `gsc_daily` hypertable scan so callers that
   * issue additional `gsc_daily` queries in the same wave can share a
   * concurrency cap (preventing Postgres `53200 out_of_memory`).
   */
  runGscDaily?: <T>(task: () => Promise<T>) => Promise<T>;
};

/**
 * Computes sync-status entries from already-loaded `project_gsc_properties`
 * rows so callers that also need the property list (e.g. `listProjectsForUser`)
 * do not query `gsc_properties` twice.
 */
export async function getProjectSyncStatusesForProperties(
  projectIds: number[],
  properties: readonly gscPropertyRepo.GscPropertyRow[],
  now: Date = new Date(),
  options?: ProjectSyncStatusOptions,
): Promise<Map<number, ProjectSyncStatus>> {
  const statuses = new Map<number, ProjectSyncStatus>(
    projectIds.map((projectId) => [projectId, emptyStatus(projectId)]),
  );
  if (projectIds.length === 0) return statuses;

  const latestSyncAtByProject = new Map<number, Date>();

  for (const property of properties) {
    const status = statuses.get(property.projectId);
    if (!status) continue;

    status.gscProperty = property.propertyUrl;
    status.syncStatus = property.lastSyncStatus ?? "not-started";
    recordLatest(
      latestSyncAtByProject,
      property.projectId,
      property.lastSyncAt,
    );
  }

  const propertyIds = properties.map((property) => property.id);

  if (propertyIds.length > 0) {
    const cutoff = subtractDaysIso(
      now.toISOString().split("T")[0] as string,
      FRESHNESS_LOOKBACK_DAYS,
    );
    const runGscDaily = options?.runGscDaily ?? ((task) => task());

    const [latestSyncJobRows, latestFetchRows] = await Promise.all([
      syncJobRepo.latestCompletedByPropertyIds(propertyIds),
      runGscDaily(() =>
        gscDailyRepo.latestFetchedAtByPropertyIds(propertyIds, cutoff),
      ),
    ]);

    for (const row of latestSyncJobRows) {
      recordLatest(latestSyncAtByProject, row.projectId, row.lastSyncAt);
    }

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

/**
 * Single source of truth for "is this project connected to GSC, and how fresh is
 * its data". Consumed by the project list endpoint and the MCP project tools so
 * an agent and the UI never disagree about sync state.
 */
export async function getProjectSyncStatuses(
  projectIds: number[],
  now: Date = new Date(),
): Promise<Map<number, ProjectSyncStatus>> {
  if (projectIds.length === 0) return new Map();

  const properties = await gscPropertyRepo.findByProjectIds(projectIds);
  return getProjectSyncStatusesForProperties(projectIds, properties, now);
}

export async function getProjectSyncStatus(
  projectId: number,
  now: Date = new Date(),
): Promise<ProjectSyncStatus> {
  const statuses = await getProjectSyncStatuses([projectId], now);
  return statuses.get(projectId) ?? emptyStatus(projectId);
}
