import { and, eq, inArray, isNull } from "drizzle-orm";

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
    .where(
      and(inArray(gscConnections.id, ids), eq(gscConnections.userId, userId)),
    )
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
    .where(
      and(inArray(gscConnections.id, ids), eq(gscConnections.userId, userId)),
    )
    .returning()
    .execute();
}

/**
 * Marks a connection as needing the user to reconnect, and clears that mark.
 * Split of the state spec 1.4 found missing: AUTH_ERROR was detected and
 * emailed about, but nothing recorded it, so nothing could display it.
 *
 * `markReauthRequired` does not overwrite an existing timestamp — the first
 * time Google refused is the useful one, and every retry after that would
 * otherwise push the date forward and make a month-old breakage look fresh.
 */
export async function markReauthRequired(
  id: number,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(gscConnections)
    .set({ reauthRequiredAt: at })
    .where(
      and(eq(gscConnections.id, id), isNull(gscConnections.reauthRequiredAt)),
    )
    .execute();
}

/** Clears the reconnect mark — called when OAuth completes successfully. */
export async function clearReauthRequired(id: number): Promise<void> {
  await db
    .update(gscConnections)
    .set({ reauthRequiredAt: null })
    .where(eq(gscConnections.id, id))
    .execute();
}

/** Whether the user has any Search Console connection (a live grant). */
export async function existsForUser(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: gscConnections.id })
    .from(gscConnections)
    .where(eq(gscConnections.userId, userId))
    .limit(1);
  return rows.length > 0;
}
