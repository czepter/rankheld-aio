import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";

import { db } from "#server/db";
import {
  analyticsTokenConnections,
  gaConnections,
  projectAnalyticsSources,
  projects,
  user,
} from "#server/db/schema.postgres";

export type AnalyticsSourceRow = typeof projectAnalyticsSources.$inferSelect;
export type NewAnalyticsSource = typeof projectAnalyticsSources.$inferInsert;

export async function insertSource(
  values: NewAnalyticsSource,
): Promise<AnalyticsSourceRow | undefined> {
  const rows = await db
    .insert(projectAnalyticsSources)
    .values(values)
    .returning();
  return rows[0];
}

export async function updateSource(
  id: number,
  values: Partial<NewAnalyticsSource>,
): Promise<AnalyticsSourceRow | undefined> {
  const rows = await db
    .update(projectAnalyticsSources)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(projectAnalyticsSources.id, id))
    .returning();
  return rows[0];
}

/** A project has at most one property. */
export async function findByProjectId(
  projectId: number,
): Promise<AnalyticsSourceRow | null> {
  const rows = await db
    .select()
    .from(projectAnalyticsSources)
    .where(eq(projectAnalyticsSources.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}

/** The sources of the given projects, at most one each. */
export async function findByProjectIds(
  projectIds: number[],
): Promise<AnalyticsSourceRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select()
    .from(projectAnalyticsSources)
    .where(inArray(projectAnalyticsSources.projectId, projectIds));
}

/** The source with its connection (both null after a disconnect). */
export async function findByProjectIdWithConnection(projectId: number) {
  const property = await db.query.projectAnalyticsSources.findFirst({
    where: eq(projectAnalyticsSources.projectId, projectId),
    with: { gaConnection: true, tokenConnection: true },
  });
  return property ?? null;
}

export async function findByIdWithConnection(id: number) {
  const property = await db.query.projectAnalyticsSources.findFirst({
    where: eq(projectAnalyticsSources.id, id),
    with: { gaConnection: true, tokenConnection: true },
  });
  return property ?? null;
}

export type AnalyticsSourceWithConnection = NonNullable<
  Awaited<ReturnType<typeof findByIdWithConnection>>
>;

export async function deleteByProjectIdReturning(
  projectId: number,
): Promise<AnalyticsSourceRow[]> {
  return db
    .delete(projectAnalyticsSources)
    .where(eq(projectAnalyticsSources.projectId, projectId))
    .returning()
    .execute();
}

/** Properties that still reference one of the given connections. */
export async function findByConnectionIds(
  connectionIds: number[],
): Promise<AnalyticsSourceRow[]> {
  if (connectionIds.length === 0) return [];
  return db
    .select()
    .from(projectAnalyticsSources)
    .where(inArray(projectAnalyticsSources.gaConnectionId, connectionIds))
    .execute();
}

const hasConnection = () =>
  or(
    isNotNull(projectAnalyticsSources.gaConnectionId),
    isNotNull(projectAnalyticsSources.tokenConnectionId),
  );

/**
 * Every source that is connected and not disconnected, with its connection:
 * the fan-out of the nightly sync.
 */
export async function listActiveWithConnection() {
  const rows = await db.query.projectAnalyticsSources.findMany({
    where: and(isNull(projectAnalyticsSources.disconnectedAt), hasConnection()),
    with: { gaConnection: true, tokenConnection: true },
  });
  return rows;
}

/** Sources bound to a token connection, for a replaced token. */
export async function findByTokenConnectionId(
  tokenConnectionId: number,
): Promise<AnalyticsSourceRow[]> {
  return db
    .select()
    .from(projectAnalyticsSources)
    .where(eq(projectAnalyticsSources.tokenConnectionId, tokenConnectionId));
}

/**
 * Ids of the projects whose analytics source is connected and has completed
 * a sync: what a derived job (RANKH-66) fans out over.
 */
export async function listSyncedConnectedProjects(): Promise<
  Array<{ projectId: number; analyticsSourceId: number }>
> {
  const rows = await db
    .select({
      projectId: projectAnalyticsSources.projectId,
      analyticsSourceId: projectAnalyticsSources.id,
    })
    .from(projectAnalyticsSources)
    .where(
      and(
        isNull(projectAnalyticsSources.disconnectedAt),
        hasConnection(),
        isNotNull(projectAnalyticsSources.lastSyncAt),
        eq(projectAnalyticsSources.lastSyncStatus, "completed"),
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
    .update(projectAnalyticsSources)
    .set({
      backfillStatus,
      ...(lastSyncStatus ? { lastSyncStatus } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projectAnalyticsSources.id, id))
    .execute();
}

export async function markSyncCompleted(
  id: number,
  values: {
    lastSyncAt: Date;
    lastSyncStatus: string;
    lastSyncNotes: AnalyticsSourceRow["lastSyncNotes"];
    backfillStatus?: string;
  },
): Promise<void> {
  await db
    .update(projectAnalyticsSources)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(projectAnalyticsSources.id, id))
    .execute();
}

export async function markSyncStatus(
  id: number,
  lastSyncStatus: string,
): Promise<void> {
  await db
    .update(projectAnalyticsSources)
    .set({ lastSyncStatus, updatedAt: new Date() })
    .where(eq(projectAnalyticsSources.id, id))
    .execute();
}

export type AnalyticsAuthExpiredContextRow = {
  projectCuid: string;
  projectName: string;
  provider: AnalyticsSourceRow["provider"];
  propertyName: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: string | null;
  mailsEnabled: boolean;
  gaConnectionId: number | null;
  googleAccountEmail: string | null;
  tokenConnectionId: number | null;
  connectionLabel: string | null;
};

/**
 * Source, project, owner and connection for the reconnect mail. Does not
 * select any token.
 */
export async function findAuthExpiredNotificationContext(
  projectId: number,
  analyticsSourceId: number,
): Promise<AnalyticsAuthExpiredContextRow | null> {
  const rows = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      provider: projectAnalyticsSources.provider,
      propertyName: projectAnalyticsSources.siteName,
      ownerId: user.id,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
      gaConnectionId: gaConnections.id,
      googleAccountEmail: gaConnections.googleAccountEmail,
      tokenConnectionId: analyticsTokenConnections.id,
      connectionLabel: analyticsTokenConnections.label,
    })
    .from(projectAnalyticsSources)
    .innerJoin(projects, eq(projectAnalyticsSources.projectId, projects.id))
    .innerJoin(user, eq(projects.userId, user.id))
    .leftJoin(
      gaConnections,
      eq(projectAnalyticsSources.gaConnectionId, gaConnections.id),
    )
    .leftJoin(
      analyticsTokenConnections,
      eq(
        projectAnalyticsSources.tokenConnectionId,
        analyticsTokenConnections.id,
      ),
    )
    .where(
      and(
        eq(projectAnalyticsSources.id, analyticsSourceId),
        eq(projects.id, projectId),
      ),
    )
    .limit(1)
    .execute();

  const row = rows[0];
  if (!row || (!row.gaConnectionId && !row.tokenConnectionId)) return null;
  return row;
}
