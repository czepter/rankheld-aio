import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  bingConnections,
  projectBingSites,
  projects,
  user,
  type BingSyncStatus,
} from "#server/db/schema.postgres";

import type { BingConnectionRow } from "./bing-connection.repo";

export type BingSiteRow = typeof projectBingSites.$inferSelect;
export type NewBingSite = typeof projectBingSites.$inferInsert;
export type BingSiteWithConnection = {
  site: BingSiteRow;
  connection: BingConnectionRow | null;
};

export async function findByProjectId(
  projectId: number,
): Promise<BingSiteRow | null> {
  const rows = await db
    .select()
    .from(projectBingSites)
    .where(eq(projectBingSites.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByIdWithConnection(
  siteId: number,
): Promise<BingSiteWithConnection | null> {
  const rows = await db
    .select({ site: projectBingSites, connection: bingConnections })
    .from(projectBingSites)
    .leftJoin(
      bingConnections,
      eq(projectBingSites.bingConnectionId, bingConnections.id),
    )
    .where(eq(projectBingSites.id, siteId))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByProjectIdWithConnection(
  projectId: number,
): Promise<BingSiteWithConnection | null> {
  const rows = await db
    .select({ site: projectBingSites, connection: bingConnections })
    .from(projectBingSites)
    .leftJoin(
      bingConnections,
      eq(projectBingSites.bingConnectionId, bingConnections.id),
    )
    .where(eq(projectBingSites.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function insert(values: NewBingSite): Promise<BingSiteRow> {
  const [row] = await db.insert(projectBingSites).values(values).returning();
  return row!;
}

export async function update(
  id: number,
  values: Partial<
    Pick<
      BingSiteRow,
      | "bingConnectionId"
      | "siteUrl"
      | "lastSyncAt"
      | "lastSyncStatus"
      | "lastSyncError"
      | "canSubmit"
    >
  >,
): Promise<BingSiteRow | null> {
  const [row] = await db
    .update(projectBingSites)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(projectBingSites.id, id))
    .returning();
  return row ?? null;
}

/** Cascades every Bing dataset of the project. */
export async function deleteByProjectIdReturning(
  projectId: number,
): Promise<BingSiteRow[]> {
  return db
    .delete(projectBingSites)
    .where(eq(projectBingSites.projectId, projectId))
    .returning();
}

export async function findByConnectionIds(
  connectionIds: number[],
): Promise<BingSiteRow[]> {
  if (connectionIds.length === 0) return [];
  return db
    .select()
    .from(projectBingSites)
    .where(inArray(projectBingSites.bingConnectionId, connectionIds));
}

/** Every site with its connection; the scheduled fan-out filters by gate. */
export async function listAllWithConnection(): Promise<
  BingSiteWithConnection[]
> {
  return db
    .select({ site: projectBingSites, connection: bingConnections })
    .from(projectBingSites)
    .leftJoin(
      bingConnections,
      eq(projectBingSites.bingConnectionId, bingConnections.id),
    );
}

export async function setSyncStatus(
  id: number,
  values: { status: BingSyncStatus; error?: string | null; at?: Date },
): Promise<void> {
  await db
    .update(projectBingSites)
    .set({
      lastSyncStatus: values.status,
      lastSyncError: values.error ?? null,
      ...(values.at ? { lastSyncAt: values.at } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projectBingSites.id, id))
    .execute();
}

export async function setCanSubmit(
  id: number,
  canSubmit: boolean,
): Promise<void> {
  await db
    .update(projectBingSites)
    .set({ canSubmit, updatedAt: new Date() })
    .where(eq(projectBingSites.id, id))
    .execute();
}

export type BingAuthExpiredNotificationContextRow = {
  projectCuid: string;
  projectName: string;
  siteUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: string | null;
  mailsEnabled: boolean;
  bingConnectionId: number;
  accountEmail: string;
  connectionUpdatedAt: Date;
};

/**
 * Site, project, owner and connection for the reconnect email. Never selects
 * the encrypted tokens.
 */
export async function findAuthExpiredNotificationContext(
  projectId: number,
  siteId: number,
): Promise<BingAuthExpiredNotificationContextRow | null> {
  const rows = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      siteUrl: projectBingSites.siteUrl,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
      bingConnectionId: bingConnections.id,
      accountEmail: bingConnections.accountEmail,
      connectionUpdatedAt: bingConnections.updatedAt,
    })
    .from(projectBingSites)
    .innerJoin(projects, eq(projectBingSites.projectId, projects.id))
    .innerJoin(user, eq(projects.userId, user.id))
    .innerJoin(
      bingConnections,
      eq(projectBingSites.bingConnectionId, bingConnections.id),
    )
    .where(and(eq(projectBingSites.id, siteId), eq(projects.id, projectId)))
    .limit(1)
    .execute();
  return rows[0] ?? null;
}
