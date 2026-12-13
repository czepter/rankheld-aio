import { and, asc, eq, inArray, isNull, lt, notExists } from "drizzle-orm";

import { db } from "#server/db";
import {
  analyticsTokenConnections,
  projectAnalyticsSources,
} from "#server/db/schema.postgres";

export type AnalyticsTokenConnectionRow =
  typeof analyticsTokenConnections.$inferSelect;
export type NewAnalyticsTokenConnection =
  typeof analyticsTokenConnections.$inferInsert;

export async function insert(
  values: NewAnalyticsTokenConnection,
): Promise<AnalyticsTokenConnectionRow | undefined> {
  const rows = await db
    .insert(analyticsTokenConnections)
    .values(values)
    .returning();
  return rows[0];
}

export async function findByIdForUser(
  id: number,
  userId: string,
): Promise<AnalyticsTokenConnectionRow | null> {
  const rows = await db
    .select()
    .from(analyticsTokenConnections)
    .where(
      and(
        eq(analyticsTokenConnections.id, id),
        eq(analyticsTokenConnections.userId, userId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listByUser(
  userId: string,
): Promise<AnalyticsTokenConnectionRow[]> {
  return db
    .select()
    .from(analyticsTokenConnections)
    .where(eq(analyticsTokenConnections.userId, userId))
    .orderBy(asc(analyticsTokenConnections.id));
}

/** Stores a new token and drops the reconnect mark of the old one. */
export async function replaceToken(
  id: number,
  userId: string,
  tokenEncrypted: string,
): Promise<void> {
  await db
    .update(analyticsTokenConnections)
    .set({ tokenEncrypted, reauthRequiredAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(analyticsTokenConnections.id, id),
        eq(analyticsTokenConnections.userId, userId),
      ),
    )
    .execute();
}

/** Keeps the first refusal: a later one does not move the date. */
export async function markReauthRequired(
  id: number,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(analyticsTokenConnections)
    .set({ reauthRequiredAt: at })
    .where(
      and(
        eq(analyticsTokenConnections.id, id),
        isNull(analyticsTokenConnections.reauthRequiredAt),
      ),
    )
    .execute();
}

export async function clearReauthRequired(id: number): Promise<void> {
  await db
    .update(analyticsTokenConnections)
    .set({ reauthRequiredAt: null })
    .where(eq(analyticsTokenConnections.id, id))
    .execute();
}

const unused = () =>
  notExists(
    db
      .select({ one: projectAnalyticsSources.id })
      .from(projectAnalyticsSources)
      .where(
        eq(
          projectAnalyticsSources.tokenConnectionId,
          analyticsTokenConnections.id,
        ),
      ),
  );

/** Deletes those of the user's given connections that no project uses. */
export async function deleteUnusedByIds(
  ids: number[],
  userId: string,
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .delete(analyticsTokenConnections)
    .where(
      and(
        inArray(analyticsTokenConnections.id, ids),
        eq(analyticsTokenConnections.userId, userId),
        unused(),
      ),
    )
    .returning({ id: analyticsTokenConnections.id });
  return rows.length;
}

/**
 * Deletes connections made before `createdBefore` that no project uses, of one
 * user or of everyone: a token nobody picked a site for is not kept.
 */
export async function deleteAbandoned(
  createdBefore: Date,
  userId?: string,
): Promise<number> {
  const rows = await db
    .delete(analyticsTokenConnections)
    .where(
      and(
        userId ? eq(analyticsTokenConnections.userId, userId) : undefined,
        lt(analyticsTokenConnections.createdAt, createdBefore),
        unused(),
      ),
    )
    .returning({ id: analyticsTokenConnections.id });
  return rows.length;
}
