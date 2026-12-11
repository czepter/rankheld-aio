import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  gaConnections,
  projectGaProperties,
  projects,
  user,
} from "#server/db/schema.postgres";

export type GaPropertyRow = typeof projectGaProperties.$inferSelect;
export type NewGaProperty = typeof projectGaProperties.$inferInsert;

export async function insertProperty(
  values: NewGaProperty,
): Promise<GaPropertyRow | undefined> {
  const rows = await db.insert(projectGaProperties).values(values).returning();
  return rows[0];
}

export async function updateProperty(
  id: number,
  values: Partial<NewGaProperty>,
): Promise<GaPropertyRow | undefined> {
  const rows = await db
    .update(projectGaProperties)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(projectGaProperties.id, id))
    .returning();
  return rows[0];
}

/** A project has at most one property. */
export async function findByProjectId(
  projectId: number,
): Promise<GaPropertyRow | null> {
  const rows = await db
    .select()
    .from(projectGaProperties)
    .where(eq(projectGaProperties.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}

/** The property with its OAuth connection (null after a disconnect). */
export async function findByProjectIdWithConnection(projectId: number) {
  const property = await db.query.projectGaProperties.findFirst({
    where: eq(projectGaProperties.projectId, projectId),
    with: { gaConnection: true },
  });
  return property ?? null;
}

export async function findByIdWithConnection(id: number) {
  const property = await db.query.projectGaProperties.findFirst({
    where: eq(projectGaProperties.id, id),
    with: { gaConnection: true },
  });
  return property ?? null;
}

export type GaPropertyWithConnection = NonNullable<
  Awaited<ReturnType<typeof findByIdWithConnection>>
>;

export async function deleteByProjectIdReturning(
  projectId: number,
): Promise<GaPropertyRow[]> {
  return db
    .delete(projectGaProperties)
    .where(eq(projectGaProperties.projectId, projectId))
    .returning()
    .execute();
}

/** Properties that still reference one of the given connections. */
export async function findByConnectionIds(
  connectionIds: number[],
): Promise<GaPropertyRow[]> {
  if (connectionIds.length === 0) return [];
  return db
    .select()
    .from(projectGaProperties)
    .where(inArray(projectGaProperties.gaConnectionId, connectionIds))
    .execute();
}

/**
 * Every property that is connected and not disconnected, with its connection:
 * the fan-out of the nightly sync.
 */
export async function listActiveWithConnection() {
  const rows = await db.query.projectGaProperties.findMany({
    where: and(
      isNull(projectGaProperties.disconnectedAt),
      isNotNull(projectGaProperties.gaConnectionId),
    ),
    with: { gaConnection: true },
  });
  return rows;
}

/**
 * Ids of the projects whose analytics property is connected and has completed
 * a sync: what a derived job (RANKH-66) fans out over.
 */
export async function listSyncedConnectedProjects(): Promise<
  Array<{ projectId: number; projectGaPropertyId: number }>
> {
  const rows = await db
    .select({
      projectId: projectGaProperties.projectId,
      projectGaPropertyId: projectGaProperties.id,
    })
    .from(projectGaProperties)
    .where(
      and(
        isNull(projectGaProperties.disconnectedAt),
        isNotNull(projectGaProperties.gaConnectionId),
        isNotNull(projectGaProperties.lastSyncAt),
        eq(projectGaProperties.lastSyncStatus, "completed"),
      ),
    );
  return rows;
}

export async function setBackfillStatus(
  id: number,
  backfillStatus: string,
  lastSyncStatus?: string,
): Promise<void> {
  await db
    .update(projectGaProperties)
    .set({
      backfillStatus,
      ...(lastSyncStatus ? { lastSyncStatus } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projectGaProperties.id, id))
    .execute();
}

export async function markSyncCompleted(
  id: number,
  values: {
    lastSyncAt: Date;
    lastSyncStatus: string;
    lastSyncNotes: GaPropertyRow["lastSyncNotes"];
    backfillStatus?: string;
  },
): Promise<void> {
  await db
    .update(projectGaProperties)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(projectGaProperties.id, id))
    .execute();
}

export async function markSyncStatus(
  id: number,
  lastSyncStatus: string,
): Promise<void> {
  await db
    .update(projectGaProperties)
    .set({ lastSyncStatus, updatedAt: new Date() })
    .where(eq(projectGaProperties.id, id))
    .execute();
}

export type GaAuthExpiredNotificationContextRow = {
  projectCuid: string;
  projectName: string;
  propertyName: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: string | null;
  gaConnectionId: number;
  googleAccountEmail: string;
  connectionUpdatedAt: Date;
};

/**
 * Property, project, owner and connection for the reconnect mail. Does not
 * select the encrypted tokens.
 */
export async function findAuthExpiredNotificationContext(
  projectId: number,
  projectGaPropertyId: number,
): Promise<GaAuthExpiredNotificationContextRow | null> {
  const rows = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      propertyName: projectGaProperties.propertyName,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      gaConnectionId: gaConnections.id,
      googleAccountEmail: gaConnections.googleAccountEmail,
      connectionUpdatedAt: gaConnections.updatedAt,
    })
    .from(projectGaProperties)
    .innerJoin(projects, eq(projectGaProperties.projectId, projects.id))
    .innerJoin(user, eq(projects.userId, user.id))
    .innerJoin(
      gaConnections,
      eq(projectGaProperties.gaConnectionId, gaConnections.id),
    )
    .where(
      and(
        eq(projectGaProperties.id, projectGaPropertyId),
        eq(projects.id, projectId),
      ),
    )
    .limit(1)
    .execute();

  return rows[0] ?? null;
}

/** Whether the given projects' property needs a reconnect, per project. */
export async function listReauthRequiredByProjectIds(
  projectIds: number[],
): Promise<Array<{ projectId: number; reauthRequiredAt: Date }>> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({
      projectId: projectGaProperties.projectId,
      reauthRequiredAt: gaConnections.reauthRequiredAt,
    })
    .from(projectGaProperties)
    .innerJoin(
      gaConnections,
      eq(projectGaProperties.gaConnectionId, gaConnections.id),
    )
    .where(
      and(
        inArray(projectGaProperties.projectId, projectIds),
        isNotNull(gaConnections.reauthRequiredAt),
      ),
    );
  return rows.map((row) => ({
    projectId: row.projectId,
    reauthRequiredAt: row.reauthRequiredAt!,
  }));
}
