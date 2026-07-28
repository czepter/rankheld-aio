import { and, eq, gt } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";

export type ProjectRow = typeof projects.$inferSelect;

export async function findByCuidAndUser(
  projectCuid: string,
  userId: string,
): Promise<ProjectRow | null> {
  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.cuid, projectCuid)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Unscoped lookup by cuid, no ownership check. Only for privileged/system
 * call paths (see server/services/context.ts) — user-facing code must go
 * through `findByCuidAndUser`.
 */
export async function findByCuid(
  projectCuid: string,
): Promise<ProjectRow | null> {
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.cuid, projectCuid))
    .limit(1);
  return rows[0] ?? null;
}

export async function listByUser(userId: string): Promise<ProjectRow[]> {
  return db.select().from(projects).where(eq(projects.userId, userId));
}

/**
 * Keyset pagination by ascending id. `afterId` null starts from the beginning.
 * Returns at most `limit` rows; callers asking for limit+1 detect "more".
 */
export async function listByUserAfterId(
  userId: string,
  afterId: number | null,
  limit: number,
): Promise<ProjectRow[]> {
  const where =
    afterId === null
      ? eq(projects.userId, userId)
      : and(eq(projects.userId, userId), gt(projects.id, afterId));

  return db
    .select()
    .from(projects)
    .where(where)
    .orderBy(projects.id)
    .limit(limit);
}
