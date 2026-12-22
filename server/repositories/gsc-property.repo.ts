import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  projects,
  user,
} from "#server/db/schema.postgres";

export type GscPropertyRow = {
  id: number;
  projectId: number;
  propertyUrl: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
};

/**
 * Attached GSC properties for the given projects. `lastSyncAt` is a plain
 * typed-column select, so Drizzle's own decoder (PgTimestamp#mapFromDriverValue)
 * already normalizes the naive `timestamp without time zone` string as UTC —
 * no extra mapping needed here. See gsc-daily.repo.ts / sync-job.repo.ts for
 * why the same is NOT true of `MAX(...)` aggregates.
 */
export async function findByProjectIds(
  projectIds: number[],
): Promise<GscPropertyRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select({
      id: projectGscProperties.id,
      projectId: projectGscProperties.projectId,
      propertyUrl: projectGscProperties.propertyUrl,
      lastSyncAt: projectGscProperties.lastSyncAt,
      lastSyncStatus: projectGscProperties.lastSyncStatus,
    })
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.projectId, projectIds));
}

/**
 * A single GSC property joined with its OAuth connection (or `null` if the
 * property has none), for the worker sync path. Moved verbatim from
 * `db.query.projectGscProperties.findFirst({ with: { gscConnection: true }
 * })` in server/workers/processors/gsc-incremental.ts and
 * gsc-backfill.ts — both processors used the identical query.
 */
export async function findByIdWithConnection(projectGscPropertyId: number) {
  const property = await db.query.projectGscProperties.findFirst({
    where: eq(projectGscProperties.id, projectGscPropertyId),
    with: { gscConnection: true },
  });
  return property ?? null;
}

export type GscPropertyWithConnection = NonNullable<
  Awaited<ReturnType<typeof findByIdWithConnection>>
>;

/**
 * Marks a property's sync as completed — moved verbatim from the identical
 * `db.update(projectGscProperties).set({ lastSyncAt, lastSyncStatus
 * }).where(eq(id, projectGscPropertyId))` call duplicated in both
 * gsc-incremental.ts and gsc-backfill.ts.
 */
/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): ids of a project's
 * GSC properties, narrowed to a single id when `projectGscPropertyId` is
 * given. Moved verbatim (as the query shape) from the identical
 * `db.select({ id }).from(projectGscProperties).where(...)` blocks inlined
 * in server/workers/processors/t2-derive.ts (`getTopQueries`/`getTopPages`/
 * `getQueryDailyValues`/`getPageDailyValues`/`countPositionChanges`, all
 * project-id-only) and unassigned-keyword-derive.ts's `loadPropertyIds`
 * (project-id + optional property-id).
 */
export async function idsByProjectAndOptionalPropertyId(
  projectId: number,
  projectGscPropertyId?: number,
): Promise<number[]> {
  const predicates = [eq(projectGscProperties.projectId, projectId)];
  if (typeof projectGscPropertyId === "number") {
    predicates.push(eq(projectGscProperties.id, projectGscPropertyId));
  }

  const rows = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(and(...predicates))
    .execute();

  return rows.map((row) => row.id);
}

export async function markSyncCompleted(
  projectGscPropertyId: number,
  values: { lastSyncAt: Date; lastSyncStatus: string },
): Promise<void> {
  await db
    .update(projectGscProperties)
    .set(values)
    .where(eq(projectGscProperties.id, projectGscPropertyId))
    .execute();
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a single GSC property
 * joined with its parent project (or `null` if the property does not exist).
 * Moved verbatim from `db.query.projectGscProperties.findFirst({ with: {
 * project: true } })` in server/workers/processors/page-discovery.ts, which
 * reads `property.projectId`, `property.propertyType`,
 * `property.project?.cwvEnabled` and `property.project?.rootUrl` off the
 * result.
 */
export async function findByIdWithProject(projectGscPropertyId: number) {
  const property = await db.query.projectGscProperties.findFirst({
    where: eq(projectGscProperties.id, projectGscPropertyId),
    with: { project: true },
  });
  return property ?? null;
}

export type GscPropertyWithProject = NonNullable<
  Awaited<ReturnType<typeof findByIdWithProject>>
>;

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): every GSC property
 * joined with its OAuth connection (or `null` per-row if it has none) —
 * moved verbatim from `db.query.projectGscProperties.findMany({ with: {
 * gscConnection: true } })`, duplicated identically in
 * server/workers/lib/cron-scheduler.ts's `scheduleDailyPageDiscovery` and
 * `scheduleGscFreshnessProbe`.
 */
export async function findAllWithConnection(): Promise<
  GscPropertyWithConnection[]
> {
  return db.query.projectGscProperties.findMany({
    with: { gscConnection: true },
  });
}

export type GscAuthExpiredNotificationContextRow = {
  projectCuid: string;
  projectName: string;
  propertyUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: string | null;
  mailsEnabled: boolean;
  gscConnectionId: number;
  googleAccountEmail: string;
  connectionUpdatedAt: Date;
};

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the inner-join
 * context row (property + owning project + owning user + OAuth connection)
 * used to build the "GSC auth expired" reconnect email. Moved verbatim from
 * server/workers/lib/gsc-auth-expired-notification.ts's
 * `loadGscAuthExpiredNotificationContext` — same projection, same
 * `innerJoin` chain, same `and(eq(propertyId), eq(projectId))` predicate,
 * same `limit(1)`. Deliberately does not select
 * `gscConnections.accessTokenEncrypted`/`refreshTokenEncrypted` — see that
 * file's characterization test for why (token-safety assertion).
 */
export async function findAuthExpiredNotificationContext(
  projectId: number,
  projectGscPropertyId: number,
): Promise<GscAuthExpiredNotificationContextRow | null> {
  const rows = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      propertyUrl: projectGscProperties.propertyUrl,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
      gscConnectionId: gscConnections.id,
      googleAccountEmail: gscConnections.googleAccountEmail,
      connectionUpdatedAt: gscConnections.updatedAt,
    })
    .from(projectGscProperties)
    .innerJoin(projects, eq(projectGscProperties.projectId, projects.id))
    .innerJoin(user, eq(projects.userId, user.id))
    .innerJoin(
      gscConnections,
      eq(projectGscProperties.gscConnectionId, gscConnections.id),
    )
    .where(
      and(
        eq(projectGscProperties.id, projectGscPropertyId),
        eq(projects.id, projectId),
      ),
    )
    .limit(1)
    .execute();

  return rows[0] ?? null;
}

export type ProjectGscPropertyRow = typeof projectGscProperties.$inferSelect;
export type NewProjectGscProperty = typeof projectGscProperties.$inferInsert;

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the existing-property
 * lookup used by server/api/projects/[cuid]/gsc-connect.post.ts before
 * insert-or-update. Moved verbatim: when `reconnect` is true it matches any
 * property already on the project; otherwise it additionally matches
 * `propertyUrl`, exactly as the original inline `reconnect === true ? ... :
 * and(...)` ternary did.
 */
export async function findExistingForConnect(
  projectId: number,
  propertyUrl: string,
  reconnect: boolean,
): Promise<ProjectGscPropertyRow | null> {
  const rows = await db
    .select()
    .from(projectGscProperties)
    .where(
      reconnect
        ? eq(projectGscProperties.projectId, projectId)
        : and(
            eq(projectGscProperties.projectId, projectId),
            eq(projectGscProperties.propertyUrl, propertyUrl),
          ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): moved verbatim from
 * gsc-connect.post.ts's `db.insert(projectGscProperties).values({...}).returning()`.
 */
export async function insertProperty(
  values: NewProjectGscProperty,
): Promise<ProjectGscPropertyRow | undefined> {
  const rows = await db.insert(projectGscProperties).values(values).returning();
  return rows[0];
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): moved verbatim from
 * gsc-connect.post.ts's `db.update(projectGscProperties).set({...}).where(eq(id,
 * existingRows[0].id)).returning()`.
 */
export async function updateProperty(
  id: number,
  values: Partial<NewProjectGscProperty>,
): Promise<ProjectGscPropertyRow | undefined> {
  const rows = await db
    .update(projectGscProperties)
    .set(values)
    .where(eq(projectGscProperties.id, id))
    .returning();
  return rows[0];
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): every GSC property row for
 * a project, full columns. Moved verbatim (query shape) from the
 * `db.select().from(projectGscProperties).where(eq(projectId))` calls in
 * `queueProjectGscBackfillForProject` and `assertProjectHasNoGscAccount`.
 */
export async function findAllByProjectId(
  projectId: number,
): Promise<ProjectGscPropertyRow[]> {
  return db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): moved verbatim from
 * `queueProjectGscBackfillForProject`'s
 * `db.update(projectGscProperties).set({ lastSyncStatus: "queued" }).where(eq(projectId))`.
 */
export async function updateLastSyncStatusByProjectId(
  projectId: number,
  lastSyncStatus: string,
): Promise<void> {
  await db
    .update(projectGscProperties)
    .set({ lastSyncStatus })
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): deletes every GSC property
 * for a project, returning the deleted rows. Moved verbatim from
 * `disconnectProjectGscAccount`'s
 * `db.delete(projectGscProperties).where(eq(projectId)).returning()`.
 */
export async function deleteByProjectIdReturning(
  projectId: number,
): Promise<ProjectGscPropertyRow[]> {
  return db
    .delete(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))
    .returning()
    .execute();
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): every property row still
 * referencing one of the given OAuth connection ids — moved verbatim from
 * `disconnectProjectGscAccount`'s
 * `db.select().from(projectGscProperties).where(inArray(gscConnectionId, connectionIds))`,
 * used there to find connections that became orphaned after a property
 * delete.
 */
export async function findByConnectionIds(
  connectionIds: number[],
): Promise<ProjectGscPropertyRow[]> {
  if (connectionIds.length === 0) return [];
  return db
    .select()
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.gscConnectionId, connectionIds))
    .execute();
}

/**
 * The given projects' properties whose connection needs a reconnect. Only
 * connections that belong to `userId` count: a property pointing at another
 * user's connection says nothing to this user.
 */
export async function listReauthRequiredByProjectIds(
  projectIds: number[],
  userId: string,
): Promise<Array<{ projectId: number; reauthRequiredAt: Date }>> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({
      projectId: projectGscProperties.projectId,
      reauthRequiredAt: gscConnections.reauthRequiredAt,
    })
    .from(projectGscProperties)
    .innerJoin(
      gscConnections,
      eq(projectGscProperties.gscConnectionId, gscConnections.id),
    )
    .where(
      and(
        inArray(projectGscProperties.projectId, projectIds),
        eq(gscConnections.userId, userId),
        isNotNull(gscConnections.reauthRequiredAt),
      ),
    );

  return rows.map((row) => ({
    projectId: row.projectId,
    reauthRequiredAt: row.reauthRequiredAt!,
  }));
}

/**
 * The project's property with its OAuth connection and the project's owner;
 * a project has at most one property.
 */
export async function findByProjectIdWithConnection(projectId: number) {
  const property = await db.query.projectGscProperties.findFirst({
    where: eq(projectGscProperties.projectId, projectId),
    with: { gscConnection: true, project: true },
  });
  return property ?? null;
}

/** Turns the nightly URL re-inspection of a project's property on or off. */
export async function setUrlInspectionRecheckByProjectId(
  projectId: number,
  enabled: boolean,
): Promise<boolean> {
  const rows = await db
    .update(projectGscProperties)
    .set({ urlInspectionRecheck: enabled })
    .where(eq(projectGscProperties.projectId, projectId))
    .returning({ id: projectGscProperties.id });
  return rows.length > 0;
}
