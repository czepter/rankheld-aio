import { and, eq, inArray, isNull, lt, notExists } from "drizzle-orm";

import { db } from "#server/db";
import { bingConnections, projectBingSites } from "#server/db/schema.postgres";

export type BingConnectionRow = typeof bingConnections.$inferSelect;
export type NewBingConnection = typeof bingConnections.$inferInsert;

export async function insert(
  values: NewBingConnection,
): Promise<BingConnectionRow | undefined> {
  const rows = await db.insert(bingConnections).values(values).returning();
  return rows[0];
}

/** Unscoped by user: the caller compares `userId` itself. */
export async function findById(id: number): Promise<BingConnectionRow | null> {
  const rows = await db
    .select()
    .from(bingConnections)
    .where(eq(bingConnections.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByIdForUser(
  id: number,
  userId: string,
): Promise<BingConnectionRow | null> {
  const rows = await db
    .select()
    .from(bingConnections)
    .where(and(eq(bingConnections.id, id), eq(bingConnections.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByIdsForUser(
  ids: number[],
  userId: string,
): Promise<BingConnectionRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(bingConnections)
    .where(
      and(inArray(bingConnections.id, ids), eq(bingConnections.userId, userId)),
    );
}

/**
 * Stores a refreshed access token. `refreshTokenEncrypted` is only written
 * when Bing rotated it; leaving it out keeps the stored one.
 */
export async function updateTokens(
  id: number,
  values: {
    accessTokenEncrypted: string;
    refreshTokenEncrypted?: string;
    expiresAt: Date;
    scopes?: string[];
  },
): Promise<void> {
  await db
    .update(bingConnections)
    .set({
      accessTokenEncrypted: values.accessTokenEncrypted,
      expiresAt: values.expiresAt,
      ...(values.refreshTokenEncrypted !== undefined
        ? { refreshTokenEncrypted: values.refreshTokenEncrypted }
        : {}),
      ...(values.scopes !== undefined ? { scopes: values.scopes } : {}),
      updatedAt: new Date(),
    })
    .where(eq(bingConnections.id, id))
    .execute();
}

/** Deletes connections owned by `userId`, returning the deleted rows. */
export async function deleteByIdsForUserReturning(
  ids: number[],
  userId: string,
): Promise<BingConnectionRow[]> {
  if (ids.length === 0) return [];
  return db
    .delete(bingConnections)
    .where(
      and(inArray(bingConnections.id, ids), eq(bingConnections.userId, userId)),
    )
    .returning()
    .execute();
}

/** First refusal wins: an existing timestamp is not overwritten. */
export async function markReauthRequired(
  id: number,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(bingConnections)
    .set({ reauthRequiredAt: at })
    .where(
      and(eq(bingConnections.id, id), isNull(bingConnections.reauthRequiredAt)),
    )
    .execute();
}

export async function clearReauthRequired(id: number): Promise<void> {
  await db
    .update(bingConnections)
    .set({ reauthRequiredAt: null })
    .where(eq(bingConnections.id, id))
    .execute();
}

export async function existsForUser(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: bingConnections.id })
    .from(bingConnections)
    .where(eq(bingConnections.userId, userId))
    .limit(1);
  return rows.length > 0;
}

/**
 * Connections no site references and that were made before `olderThan`:
 * consents the user never bound to a project. `userId` narrows to one user.
 */
export async function findAbandoned(
  olderThan: Date,
  userId?: string,
): Promise<BingConnectionRow[]> {
  return db
    .select()
    .from(bingConnections)
    .where(
      and(
        lt(bingConnections.createdAt, olderThan),
        userId ? eq(bingConnections.userId, userId) : undefined,
        notExists(
          db
            .select({ one: projectBingSites.id })
            .from(projectBingSites)
            .where(eq(projectBingSites.bingConnectionId, bingConnections.id)),
        ),
      ),
    );
}

export async function deleteByIds(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .delete(bingConnections)
    .where(inArray(bingConnections.id, ids))
    .returning({ id: bingConnections.id });
  return rows.length;
}
