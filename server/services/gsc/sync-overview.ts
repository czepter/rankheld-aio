import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as gscSyncRepo from "#server/repositories/gsc-sync.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import * as syncJobRepo from "#server/repositories/sync-job.repo";
import { ServiceError } from "#server/services/errors";
import { syncEventMessage } from "#server/services/gsc/sync-event-message";
import { requireProjectAccess } from "#server/services/projects/access";
import { queueGscBackfillRun } from "#server/services/gsc/backfill-sync";
import { readBackfillPayload } from "#server/services/gsc/backfill-state";
import { gscBackfillStartDate } from "#server/utils/gsc-backfill-windows";
import {
  enqueueGscIncremental,
  GSC_BACKFILL_LEVELS,
} from "#server/utils/gsc-sync";
import { getRateLimiter } from "#server/utils/rate-limiter";
import {
  createProgressEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import type { SyncJobRow } from "#server/repositories/sync-job.repo";
import type { GscLevel } from "~~/shared/types/gsc";
import type { SyncEventMessage } from "#shared/types/sync-events";

/**
 * Split out of server/utils/project-gsc-sync.ts (server/utils db-import
 * cleanup, sixth sub-project). Queries moved verbatim into
 * gsc-daily.repo.ts / gsc-property.repo.ts / gsc-connection.repo.ts /
 * sync-job.repo.ts / sync-event.repo.ts / the new gsc-sync.repo.ts — see
 * each function's doc comment for its origin. This file keeps the original
 * logic: status mapping, coverage/job merging, and the GSC property lookup
 * + backfill-queue + disconnect + overview orchestration.
 *
 * `getProjectByCuidForUser` did NOT move here — every internal call site now
 * uses `requireProjectAccess` from server/services/projects/access.ts
 * instead, which throws the identical `ServiceError(404, "Project not
 * found")` for the identical `and(eq(cuid), eq(userId))` lookup (see
 * project.repo.ts#findAccessByCuid). Two call sites
 * (server/api/projects/[cuid]/syncs/events.get.ts) that imported
 * `getProjectByCuidForUser` directly now call `requireProjectAccess` too.
 */

type SyncStatus = "not-started" | "queued" | "running" | "completed" | "failed";

const GSC_INCREMENTAL_KIND = "gsc-incremental";

export type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  /** Null for a row without a code: `title` and `detail` are shown then. */
  message: SyncEventMessage | null;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

function mapSyncEvent(row: syncEventRepo.SyncEventRow): SyncLogEvent {
  return {
    id: row.id,
    cuid: row.cuid,
    type: row.type,
    message: syncEventMessage(row),
    title: row.title,
    detail: row.detail,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapSyncJobStatus(status?: string | null): SyncStatus {
  if (status === "queued") return "queued";
  if (status === "running" || status === "active") return "running";
  if (status === "completed" || status === "success") return "completed";
  if (status === "failed" || status === "error") return "failed";
  return "not-started";
}

function levelFromJobKind(kind: string): GscLevel | null {
  const rawLevel = kind.startsWith("gsc-backfill:")
    ? kind.slice("gsc-backfill:".length)
    : kind;
  return GSC_BACKFILL_LEVELS.includes(rawLevel as GscLevel)
    ? (rawLevel as GscLevel)
    : null;
}

function percentFromPayload(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const value = (payload as Record<string, unknown>).percentComplete;
  return typeof value === "number" ? value : null;
}

function isActiveSyncStatus(status: SyncStatus) {
  return status === "queued" || status === "running" || status === "failed";
}

export async function listProjectSyncEvents(args: {
  projectId: number;
  cursor?: number | null;
  limit?: number;
}) {
  const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
  const rows = await syncEventRepo.listGscScopedByProjectPaged(args.projectId, {
    cursor: args.cursor,
    limit: limit + 1,
  });

  const pageRows = rows.slice(0, limit);
  return {
    items: pageRows.map(mapSyncEvent),
    nextCursor: rows.length > limit ? pageRows.at(-1)!.id : null,
  };
}

export async function updateLatestProjectSyncJobStatus(args: {
  projectGscPropertyId: number;
  kind: string;
  values: Partial<SyncJobRow>;
}) {
  await syncJobRepo.updateLatestByPropertyAndKind(
    args.projectGscPropertyId,
    args.kind,
    args.values,
  );
}

export async function queueProjectGscBackfillForProject(args: {
  projectCuid: string;
  userId: string;
}) {
  const project = await requireProjectAccess(
    args.userId,
    args.projectCuid,
    "project.write",
  );

  const properties = await gscPropertyRepo.findAllByProjectId(project.id);

  if (properties.length === 0) {
    throw new ServiceError(409, "No Google Search Console property connected");
  }

  await gscPropertyRepo.updateLastSyncStatusByProjectId(project.id, "queued");

  for (const property of properties) {
    const existingData = await gscDailyRepo.existsForProperty(property.id);

    if (existingData) {
      await syncJobRepo.insertJobs([
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          kind: "gsc-incremental",
          status: "queued",
          payload: { windowDays: 5 },
        },
      ]);

      await enqueueGscIncremental({
        projectGscPropertyId: property.id,
        projectId: project.id,
      });

      await publishProjectEvent(
        project.id,
        createProgressEvent("gsc-incremental queued", 0, 0),
        { projectGscPropertyId: property.id },
      );
      continue;
    }

    await queueGscBackfillRun({
      projectGscPropertyId: property.id,
      projectId: project.id,
      backfillMonths: property.backfillMonths,
    });

    await publishProjectEvent(
      project.id,
      createProgressEvent("gsc-backfill queued", 0, 0),
      { projectGscPropertyId: property.id },
    );
  }

  return {
    projectId: project.id,
    queuedProperties: properties.length,
  };
}

export async function assertProjectHasNoGscAccount(
  projectId: number,
  options: { allowExisting?: boolean } = {},
) {
  const connectedProperties =
    await gscPropertyRepo.findAllByProjectId(projectId);

  if (connectedProperties.length > 0 && !options.allowExisting) {
    throw new ServiceError(
      409,
      "Google Search Console account already connected",
    );
  }
}

export async function disconnectProjectGscAccount(args: {
  projectCuid: string;
  userId: string;
}) {
  const project = await requireProjectAccess(
    args.userId,
    args.projectCuid,
    "google.connect",
  );

  const deletedProperties = await gscPropertyRepo.deleteByProjectIdReturning(
    project.id,
  );
  const connectionIds = [
    ...new Set(
      deletedProperties
        .map((property) => property.gscConnectionId)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];

  if (connectionIds.length === 0) {
    return {
      disconnectedProperties: deletedProperties.length,
      deletedConnections: 0,
    };
  }

  const remainingReferences =
    await gscPropertyRepo.findByConnectionIds(connectionIds);
  const stillReferencedConnectionIds = new Set(
    remainingReferences
      .map((property) => property.gscConnectionId)
      .filter((id): id is number => typeof id === "number"),
  );
  const orphanedConnectionIds = connectionIds.filter(
    (id) => !stillReferencedConnectionIds.has(id),
  );

  const deletedConnections = orphanedConnectionIds.length
    ? await gscConnectionRepo.deleteByIdsForUserReturning(
        orphanedConnectionIds,
        args.userId,
      )
    : [];

  return {
    disconnectedProperties: deletedProperties.length,
    deletedConnections: deletedConnections.length,
  };
}

type QuotaStatus = {
  allowed: boolean;
  remaining: number;
  resetAt: number;
};

async function defaultQuotaStatusForEmail(email: string): Promise<QuotaStatus> {
  const rateLimiter = await getRateLimiter();
  return rateLimiter.getStatus(email, 1000, 3600);
}

async function getBackfillCoverage(projectGscPropertyId: number) {
  const rows =
    await gscSyncRepo.backfillCoverageByProperty(projectGscPropertyId);

  return rows.map((row) => ({
    level: row.level,
    status: "not-started" as SyncStatus,
    percentComplete: null as number | null,
    rowsSynced: row.rowsSynced,
    firstDate: row.firstDate,
    lastDate: row.lastDate,
    lastActivityAt: null as string | null,
  }));
}

async function getLatestSyncJobs(projectGscPropertyId: number): Promise<{
  latestByLevel: Map<GscLevel, SyncJobRow>;
  latestIncrementalJob: SyncJobRow | null;
}> {
  const jobs =
    await syncJobRepo.latestPerKindByPropertyId(projectGscPropertyId);
  const latestByLevel = new Map<GscLevel, SyncJobRow>();
  let latestIncrementalJob: SyncJobRow | null = null;

  for (const job of jobs) {
    if (job.kind === GSC_INCREMENTAL_KIND) {
      if (!latestIncrementalJob || job.id > latestIncrementalJob.id) {
        latestIncrementalJob = job;
      }
      continue;
    }

    const level = levelFromJobKind(job.kind);
    if (level) {
      const existing = latestByLevel.get(level);
      if (!existing || job.id > existing.id) {
        latestByLevel.set(level, job);
      }
    }
  }

  return { latestByLevel, latestIncrementalJob };
}

function mergeCoverageWithJobStatus(
  coverage: Awaited<ReturnType<typeof getBackfillCoverage>>,
  latestJobs: Map<GscLevel, SyncJobRow>,
) {
  return coverage.map((level) => {
    const latestJob = latestJobs.get(level.level);
    const jobStatus = mapSyncJobStatus(latestJob?.status);
    const status =
      jobStatus === "not-started" && level.rowsSynced > 0
        ? "completed"
        : jobStatus;
    return {
      ...level,
      status,
      percentComplete:
        percentFromPayload(latestJob?.payload) ??
        (status === "completed" ? 100 : null),
      lastActivityAt:
        latestJob?.updatedAt?.toISOString() ??
        latestJob?.completedAt?.toISOString() ??
        latestJob?.startedAt?.toISOString() ??
        null,
    };
  });
}

function getCurrentBackfillStatus(
  levels: ReturnType<typeof mergeCoverageWithJobStatus>,
): SyncStatus {
  if (levels.some((level) => level.status === "failed")) return "failed";
  if (levels.some((level) => level.status === "running")) return "running";
  if (levels.some((level) => level.status === "queued")) return "queued";
  if (
    levels.length > 0 &&
    levels.every((level) => level.status === "completed")
  ) {
    return "completed";
  }
  return "not-started";
}

/** Whether a windowed import is still on its way for some level. */
function hasOpenWindowedBackfill(latestJobs: Map<GscLevel, SyncJobRow>) {
  return [...latestJobs.values()].some((job) => {
    const status = mapSyncJobStatus(job.status);
    return (
      (status === "queued" || status === "running") &&
      readBackfillPayload(job.payload) !== null
    );
  });
}

function getCurrentSyncStatus(
  levels: ReturnType<typeof mergeCoverageWithJobStatus>,
  latestIncrementalJob: SyncJobRow | null,
): SyncStatus {
  const incrementalStatus = mapSyncJobStatus(latestIncrementalJob?.status);

  if (incrementalStatus !== "not-started") {
    return incrementalStatus;
  }

  return getCurrentBackfillStatus(levels);
}

export async function getProjectGscSyncOverview(args: {
  projectCuid: string;
  userId: string;
  quotaStatusForEmail?: (email: string) => Promise<QuotaStatus>;
}) {
  const quotaStatusForEmail =
    args.quotaStatusForEmail ?? defaultQuotaStatusForEmail;

  const project = await requireProjectAccess(
    args.userId,
    args.projectCuid,
    "project.read",
  );

  const properties = await gscPropertyRepo.findAllByProjectId(project.id);

  const connectionIds = [
    ...new Set(
      properties
        .map((property) => property.gscConnectionId)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];

  const connections = connectionIds.length
    ? await gscConnectionRepo.findByIdsForUser(connectionIds, args.userId)
    : [];
  const connectionById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const property = properties[0] ?? null;
  const connection = property?.gscConnectionId
    ? connectionById.get(property.gscConnectionId)
    : undefined;
  const [
    quota,
    events,
    coverage,
    { latestByLevel: latestJobs, latestIncrementalJob },
  ] = await Promise.all([
    connection
      ? quotaStatusForEmail(connection.googleAccountEmail)
      : Promise.resolve(null),
    listProjectSyncEvents({
      projectId: project.id,
      limit: 25,
    }),
    property ? getBackfillCoverage(property.id) : Promise.resolve([]),
    property
      ? getLatestSyncJobs(property.id)
      : Promise.resolve({
          latestByLevel: new Map<GscLevel, SyncJobRow>(),
          latestIncrementalJob: null,
        }),
  ]);
  const lastActivity = events.items[0] ?? null;
  const levels = mergeCoverageWithJobStatus(coverage, latestJobs);
  const plannedEndDate = new Date();
  const plannedStartDate = property
    ? gscBackfillStartDate(
        plannedEndDate.toISOString().slice(0, 10),
        property.backfillMonths,
      )
    : null;
  const rowsSynced = levels.reduce((sum, level) => sum + level.rowsSynced, 0);
  const runningLevel = levels.find((level) => level.status === "running");
  const queuedLevel = levels.find((level) => level.status === "queued");
  const activeLevel = runningLevel ?? queuedLevel ?? null;
  const activeJob = activeLevel ? latestJobs.get(activeLevel.level) : null;
  const incrementalStatus = mapSyncJobStatus(latestIncrementalJob?.status);
  const activeIncrementalJob =
    latestIncrementalJob && isActiveSyncStatus(incrementalStatus)
      ? latestIncrementalJob
      : null;
  // A finished manual sync must not hide an import that is still running.
  const statusIncrementalJob =
    incrementalStatus === "completed" && hasOpenWindowedBackfill(latestJobs)
      ? null
      : latestIncrementalJob;

  return {
    projectId: project.id,
    property: property
      ? {
          id: property.id,
          cuid: property.cuid,
          propertyUrl: property.propertyUrl,
          propertyType: property.propertyType,
          backfillMonths: property.backfillMonths,
          lastSyncStatus: property.lastSyncStatus ?? "not-started",
          googleAccountEmail: connection?.googleAccountEmail ?? null,
          /**
           * When Google last refused this connection's refresh token, i.e.
           * when the user has to reconnect. Null means healthy.
           *
           * Deliberately NOT `connection.expiresAt`: that is the access
           * token's expiry, about an hour out at all times and refreshed
           * automatically, so surfacing it would show a permanently-expiring
           * credential. This is the condition that actually needs the user
           * (spec 1.4).
           */
          reauthRequiredAt: connection?.reauthRequiredAt
            ? connection.reauthRequiredAt.toISOString()
            : null,
        }
      : null,
    quota:
      connection && quota
        ? {
            googleAccountEmail: connection.googleAccountEmail,
            limit: 1000,
            windowSeconds: 3600,
            remaining: quota.remaining,
            resetAt: new Date(quota.resetAt * 1000).toISOString(),
            allowed: quota.allowed,
          }
        : null,
    backfill: {
      configuredMonths: property?.backfillMonths ?? null,
      plannedStartDate,
      plannedEndDate: property
        ? plannedEndDate.toISOString().slice(0, 10)
        : null,
      status: property
        ? getCurrentSyncStatus(levels, statusIncrementalJob)
        : "not-connected",
      currentLevel: activeIncrementalJob ? null : (activeLevel?.level ?? null),
      percentComplete:
        percentFromPayload(activeIncrementalJob?.payload) ??
        activeLevel?.percentComplete ??
        percentFromPayload(activeJob?.payload),
      rowsSynced,
      levels,
    },
    lastActivity,
    events,
  };
}
