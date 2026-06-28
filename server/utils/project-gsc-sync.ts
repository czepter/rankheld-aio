import { db } from "#server/db";
import {
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  gscConnections,
  projectGscProperties,
  projects,
  syncEvents,
  syncJobs,
} from "#server/db/schema.postgres";
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  like,
  lt,
  or,
  sql,
} from "drizzle-orm";
import {
  enqueueGscBackfill,
  enqueueGscIncremental,
  GSC_BACKFILL_LEVELS,
} from "#server/utils/gsc-sync";
import { getRateLimiter } from "#server/utils/rate-limiter";
import { createProgressEvent, publishProjectEvent } from "#server/utils/events";
import type { GscLevel } from "~~/shared/types/gsc";

function createHttpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

const GSC_LEVEL_LABELS: Record<GscLevel, string> = {
  daily: "Täglich",
  daily_query: "Suchanfragen",
  daily_page: "Seiten",
  daily_query_page: "Suchanfragen + Seiten",
  daily_country: "Länder",
  daily_query_country: "Suchanfragen + Länder",
  daily_page_country: "Seiten + Länder",
};

const GSC_LEVEL_TABLES = [
  { level: "daily", table: gscDaily },
  { level: "daily_query", table: gscDailyQuery },
  { level: "daily_page", table: gscDailyPage },
  { level: "daily_query_page", table: gscDailyQueryPage },
  { level: "daily_country", table: gscDailyCountry },
  { level: "daily_query_country", table: gscDailyQueryCountry },
  { level: "daily_page_country", table: gscDailyPageCountry },
] as const;

type SyncStatus = "not-started" | "queued" | "running" | "completed" | "failed";

const GSC_INCREMENTAL_KIND = "gsc-incremental";
const GSC_SYNC_EVENT_TYPES = [
  "gsc-backfill-complete",
  "gsc-incremental-complete",
] as const;

export type SyncLogEvent = {
  id: number;
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

function mapSyncEvent(row: typeof syncEvents.$inferSelect): SyncLogEvent {
  return {
    id: row.id,
    cuid: row.cuid,
    type: row.type,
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

async function hasExistingGscData(projectGscPropertyId: number) {
  const rows = await db
    .select({ value: sql<number>`1` })
    .from(gscDaily)
    .where(eq(gscDaily.projectGscPropertyId, projectGscPropertyId))
    .limit(1)
    .execute();

  return rows.length > 0;
}

export async function getProjectByCuidForUser(args: {
  projectCuid: string;
  userId: string;
}) {
  const rows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, args.projectCuid),
        eq(projects.userId, args.userId),
      ),
    )
    .limit(1)
    .execute();

  const project = rows[0];
  if (!project) {
    throw createHttpError(404, "Project not found");
  }

  return project;
}

export async function listProjectSyncEvents(args: {
  projectId: number;
  cursor?: number | null;
  limit?: number;
}) {
  const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
  const whereParts = [
    eq(syncEvents.projectId, args.projectId),
    or(
      isNotNull(syncEvents.projectGscPropertyId),
      isNotNull(syncEvents.syncJobId),
      inArray(syncEvents.type, [...GSC_SYNC_EVENT_TYPES]),
      like(syncEvents.title, "gsc-%"),
      like(syncEvents.title, "Backfill %"),
    )!,
  ];
  if (args.cursor) {
    whereParts.push(lt(syncEvents.id, args.cursor));
  }

  const rows = await db
    .select()
    .from(syncEvents)
    .where(and(...whereParts))
    .orderBy(desc(syncEvents.id))
    .limit(limit + 1)
    .execute();

  const pageRows = rows.slice(0, limit);
  return {
    items: pageRows.map(mapSyncEvent),
    nextCursor: rows.length > limit ? pageRows.at(-1)!.id : null,
  };
}

export async function updateLatestProjectSyncJobStatus(args: {
  projectGscPropertyId: number;
  kind: string;
  values: Partial<typeof syncJobs.$inferInsert>;
}) {
  await db
    .update(syncJobs)
    .set(args.values)
    .where(
      sql`${syncJobs.id} = (
        select max(${syncJobs.id})
        from ${syncJobs}
        where ${syncJobs.projectGscPropertyId} = ${args.projectGscPropertyId}
          and ${syncJobs.kind} = ${args.kind}
      )`,
    )
    .execute();
}

export async function queueProjectGscBackfillForProject(_args: {
  projectCuid: string;
  userId: string;
}) {
  const project = await getProjectByCuidForUser(_args);

  const properties = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  if (properties.length === 0) {
    throw createHttpError(409, "No Google Search Console property connected");
  }

  await db
    .update(projectGscProperties)
    .set({ lastSyncStatus: "queued" })
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  for (const property of properties) {
    const existingData = await hasExistingGscData(property.id);

    if (existingData) {
      await db
        .insert(syncJobs)
        .values({
          projectId: project.id,
          projectGscPropertyId: property.id,
          kind: "gsc-incremental",
          status: "queued",
          payload: { windowDays: 5 },
        })
        .execute();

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

    await db
      .insert(syncJobs)
      .values(
        GSC_BACKFILL_LEVELS.map((level) => ({
          projectId: project.id,
          projectGscPropertyId: property.id,
          kind: `gsc-backfill:${level}`,
          status: "queued",
          payload: { level },
        })),
      )
      .execute();

    await enqueueGscBackfill({
      projectGscPropertyId: property.id,
      projectId: project.id,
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
  const connectedProperties = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();

  if (connectedProperties.length > 0 && !options.allowExisting) {
    throw createHttpError(
      409,
      "Google Search Console account already connected",
    );
  }
}

export async function disconnectProjectGscAccount(args: {
  projectCuid: string;
  userId: string;
}) {
  const project = await getProjectByCuidForUser(args);

  const deletedProperties = await db
    .delete(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .returning()
    .execute();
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

  const remainingReferences = await db
    .select()
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.gscConnectionId, connectionIds))
    .execute();
  const stillReferencedConnectionIds = new Set(
    remainingReferences
      .map((property) => property.gscConnectionId)
      .filter((id): id is number => typeof id === "number"),
  );
  const orphanedConnectionIds = connectionIds.filter(
    (id) => !stillReferencedConnectionIds.has(id),
  );

  const deletedConnections = orphanedConnectionIds.length
    ? await db
        .delete(gscConnections)
        .where(
          and(
            inArray(gscConnections.id, orphanedConnectionIds),
            eq(gscConnections.userId, args.userId),
          ),
        )
        .returning()
        .execute()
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
  const levels = [];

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
      label: GSC_LEVEL_LABELS[levelTable.level],
      status: "not-started" as SyncStatus,
      percentComplete: null as number | null,
      rowsSynced: coverage?.rowsSynced ?? 0,
      firstDate: coverage?.firstDate ?? null,
      lastDate: coverage?.lastDate ?? null,
      lastActivityAt: null as string | null,
    });
  }

  return levels;
}

async function getLatestBackfillJobs(projectGscPropertyId: number) {
  const jobs = await db
    .select()
    .from(syncJobs)
    .where(eq(syncJobs.projectGscPropertyId, projectGscPropertyId))
    .orderBy(desc(syncJobs.id))
    .execute();
  const latestByLevel = new Map<GscLevel, typeof syncJobs.$inferSelect>();

  for (const job of jobs) {
    const level = levelFromJobKind(job.kind);
    if (level && !latestByLevel.has(level)) {
      latestByLevel.set(level, job);
    }
  }

  return latestByLevel;
}

async function getLatestProjectSyncJob(
  projectGscPropertyId: number,
  kind: string,
) {
  const rows = await db
    .select()
    .from(syncJobs)
    .where(
      and(
        eq(syncJobs.projectGscPropertyId, projectGscPropertyId),
        eq(syncJobs.kind, kind),
      ),
    )
    .orderBy(desc(syncJobs.id))
    .limit(1)
    .execute();

  return rows[0] ?? null;
}

function mergeCoverageWithJobStatus(
  coverage: Awaited<ReturnType<typeof getBackfillCoverage>>,
  latestJobs: Map<GscLevel, typeof syncJobs.$inferSelect>,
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

function getCurrentSyncStatus(
  levels: ReturnType<typeof mergeCoverageWithJobStatus>,
  latestIncrementalJob: typeof syncJobs.$inferSelect | null,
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

  const project = await getProjectByCuidForUser(args);

  const properties = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  const connectionIds = [
    ...new Set(
      properties
        .map((property) => property.gscConnectionId)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];

  const connections = connectionIds.length
    ? await db
        .select()
        .from(gscConnections)
        .where(
          and(
            inArray(gscConnections.id, connectionIds),
            eq(gscConnections.userId, args.userId),
          ),
        )
        .execute()
    : [];
  const connectionById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const property = properties[0] ?? null;
  const connection = property?.gscConnectionId
    ? connectionById.get(property.gscConnectionId)
    : undefined;
  const quota = connection
    ? await quotaStatusForEmail(connection.googleAccountEmail)
    : null;
  const events = await listProjectSyncEvents({
    projectId: project.id,
    limit: 25,
  });
  const lastActivity = events.items[0] ?? null;
  const coverage = property ? await getBackfillCoverage(property.id) : [];
  const latestJobs = property
    ? await getLatestBackfillJobs(property.id)
    : new Map<GscLevel, typeof syncJobs.$inferSelect>();
  const latestIncrementalJob = property
    ? await getLatestProjectSyncJob(property.id, GSC_INCREMENTAL_KIND)
    : null;
  const levels = mergeCoverageWithJobStatus(coverage, latestJobs);
  const plannedEndDate = new Date();
  const plannedStartDate = property ? new Date(plannedEndDate) : null;
  if (plannedStartDate && property) {
    plannedStartDate.setMonth(
      plannedStartDate.getMonth() - property.backfillMonths,
    );
  }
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
      plannedStartDate: plannedStartDate?.toISOString().slice(0, 10) ?? null,
      plannedEndDate: property
        ? plannedEndDate.toISOString().slice(0, 10)
        : null,
      status: property
        ? getCurrentSyncStatus(levels, latestIncrementalJob)
        : "not-connected",
      currentTask: activeIncrementalJob
        ? "GSC Incremental Sync"
        : activeLevel
          ? `${GSC_LEVEL_LABELS[activeLevel.level]} Backfill`
          : null,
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
