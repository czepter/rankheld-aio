import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { gscConnections } from "#server/db/schema.postgres";

export type GscConnectionRow = typeof gscConnections.$inferSelect;
export type NewGscConnection = typeof gscConnections.$inferInsert;

/**
 * Moved verbatim from server/api/gsc/oauth-callback.get.ts's
 * `db.insert(gscConnections).values({...}).returning()` call.
 */
export async function insert(
  values: NewGscConnection,
): Promise<GscConnectionRow | undefined> {
  const rows = await db.insert(gscConnections).values(values).returning();
  return rows[0];
}

/**
 * Unscoped lookup by internal numeric id — moved verbatim from
 * server/api/gsc/connections/[id]/sites.get.ts, which checks
 * `connection.userId !== session.user.id` itself after the fetch rather than
 * scoping the WHERE clause. Preserved as-is (not folded into
 * `findByIdForUser`) to keep that adapter's query semantics identical.
 */
export async function findById(id: number): Promise<GscConnectionRow | null> {
  const rows = await db
    .select()
    .from(gscConnections)
    .where(eq(gscConnections.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Moved verbatim from server/api/projects/[cuid]/gsc-connect.post.ts, which
 * scopes the WHERE clause by userId directly (unlike sites.get.ts above).
 */
export async function findByIdForUser(
  id: number,
  userId: string,
): Promise<GscConnectionRow | null> {
  const rows = await db
    .select()
    .from(gscConnections)
    .where(and(eq(gscConnections.id, id), eq(gscConnections.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): connections by id, scoped
 * to owner — moved verbatim from `getProjectGscSyncOverview`'s
 * `db.select().from(gscConnections).where(and(inArray(id, ids), eq(userId)))`.
 */
export async function findByIdsForUser(
  ids: number[],
  userId: string,
): Promise<GscConnectionRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(gscConnections)
    .where(and(inArray(gscConnections.id, ids), eq(gscConnections.userId, userId)))
    .execute();
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): deletes connections by id,
 * scoped to owner, returning the deleted rows — moved verbatim from
 * `disconnectProjectGscAccount`'s
 * `db.delete(gscConnections).where(and(inArray(id, orphanedIds), eq(userId))).returning()`.
 */
export async function deleteByIdsForUserReturning(
  ids: number[],
  userId: string,
): Promise<GscConnectionRow[]> {
  if (ids.length === 0) return [];
  return db
    .delete(gscConnections)
    .where(and(inArray(gscConnections.id, ids), eq(gscConnections.userId, userId)))
    .returning()
    .execute();
}
