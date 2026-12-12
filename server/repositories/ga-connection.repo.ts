import {
  and,
  eq,
  inArray,
  isNull,
  lt,
  notExists,
  notInArray,
} from "drizzle-orm";

import { db } from "#server/db";
import { gaConnections, projectGaProperties } from "#server/db/schema.postgres";

export type GaConnectionRow = typeof gaConnections.$inferSelect;
export type NewGaConnection = typeof gaConnections.$inferInsert;

export async function insert(
  values: NewGaConnection,
): Promise<GaConnectionRow | undefined> {
  const rows = await db.insert(gaConnections).values(values).returning();
  return rows[0];
}

/** Unscoped by user: the caller compares `userId` itself. */
export async function findById(id: number): Promise<GaConnectionRow | null> {
  const rows = await db
    .select()
    .from(gaConnections)
    .where(eq(gaConnections.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByIdForUser(
  id: number,
  userId: string,
): Promise<GaConnectionRow | null> {
  const rows = await db
    .select()
    .from(gaConnections)
    .where(and(eq(gaConnections.id, id), eq(gaConnections.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Deletes connections owned by `userId`, returning the deleted rows. */
export async function deleteByIdsForUserReturning(
  ids: number[],
  userId: string,
): Promise<GaConnectionRow[]> {
  if (ids.length === 0) return [];
  return db
    .delete(gaConnections)
    .where(
      and(inArray(gaConnections.id, ids), eq(gaConnections.userId, userId)),
    )
    .returning()
    .execute();
}

/**
 * Marks a connection as needing the user to reconnect. Does not overwrite an
 * existing timestamp: the first refusal is the useful one.
 */
export async function markReauthRequired(
  id: number,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(gaConnections)
    .set({ reauthRequiredAt: at })
    .where(
      and(eq(gaConnections.id, id), isNull(gaConnections.reauthRequiredAt)),
    )
    .execute();
}

export async function clearReauthRequired(id: number): Promise<void> {
  await db
    .update(gaConnections)
    .set({ reauthRequiredAt: null })
    .where(eq(gaConnections.id, id))
    .execute();
}

/**
 * Connections of the user that no property references: consents that were
 * never bound to a property, or that a reconnect replaced. `createdBefore`
 * keeps a consent that is still waiting for the user to pick a property.
 */
export async function listUnusedByUser(
  userId: string,
  options: { createdBefore?: Date; excludeIds?: number[] } = {},
): Promise<GaConnectionRow[]> {
  return db
    .select()
    .from(gaConnections)
    .where(
      and(
        eq(gaConnections.userId, userId),
        notExists(
          db
            .select({ one: projectGaProperties.id })
            .from(projectGaProperties)
            .where(eq(projectGaProperties.gaConnectionId, gaConnections.id)),
        ),
        options.createdBefore
          ? lt(gaConnections.createdAt, options.createdBefore)
          : undefined,
        options.excludeIds?.length
          ? notInArray(gaConnections.id, options.excludeIds)
          : undefined,
      ),
    )
    .execute();
}

/** Users with a consent no property references, made before `createdBefore`. */
export async function listUserIdsWithUnused(
  createdBefore: Date,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: gaConnections.userId })
    .from(gaConnections)
    .where(
      and(
        notExists(
          db
            .select({ one: projectGaProperties.id })
            .from(projectGaProperties)
            .where(eq(projectGaProperties.gaConnectionId, gaConnections.id)),
        ),
        lt(gaConnections.createdAt, createdBefore),
      ),
    )
    .execute();
  return rows.map((row) => row.userId);
}

/** Whether another connection of the user is bound to a property. */
export async function hasOtherInUse(
  userId: string,
  excludeIds: number[],
): Promise<boolean> {
  const rows = await db
    .select({ id: gaConnections.id })
    .from(gaConnections)
    .innerJoin(
      projectGaProperties,
      eq(projectGaProperties.gaConnectionId, gaConnections.id),
    )
    .where(
      and(
        eq(gaConnections.userId, userId),
        excludeIds.length
          ? notInArray(gaConnections.id, excludeIds)
          : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
