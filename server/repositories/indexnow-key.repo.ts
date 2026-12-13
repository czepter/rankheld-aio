import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { indexnowKeys } from "#server/db/schema.postgres";
import type { IndexNowHostState } from "~~/shared/utils/indexnow";

export type IndexNowKeyRow = typeof indexnowKeys.$inferSelect;

export async function findByProjectId(
  projectId: number,
): Promise<IndexNowKeyRow | null> {
  const [row] = await db
    .select()
    .from(indexnowKeys)
    .where(eq(indexnowKeys.projectId, projectId))
    .limit(1);
  return row ?? null;
}

/** Null when the project already has a key (or the key is taken). */
export async function insert(values: {
  projectId: number;
  key: string;
  hosts: IndexNowHostState[];
  createdBy: string | null;
}): Promise<IndexNowKeyRow | null> {
  const [row] = await db
    .insert(indexnowKeys)
    .values(values)
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function updateHosts(
  projectId: number,
  hosts: IndexNowHostState[],
): Promise<void> {
  await db
    .update(indexnowKeys)
    .set({ hosts, updatedAt: new Date() })
    .where(eq(indexnowKeys.projectId, projectId));
}

export async function updateSettings(
  projectId: number,
  settings: {
    autoSubmit?: boolean;
    autoDailyCap?: number;
    baselinePending?: boolean;
  },
): Promise<IndexNowKeyRow | null> {
  const [row] = await db
    .update(indexnowKeys)
    .set({ ...settings, updatedAt: new Date() })
    .where(eq(indexnowKeys.projectId, projectId))
    .returning();
  return row ?? null;
}

export async function deleteByProjectId(projectId: number): Promise<boolean> {
  const rows = await db
    .delete(indexnowKeys)
    .where(eq(indexnowKeys.projectId, projectId))
    .returning({ projectId: indexnowKeys.projectId });
  return rows.length > 0;
}

export async function clearBaselinePending(projectId: number): Promise<void> {
  await db
    .update(indexnowKeys)
    .set({ baselinePending: false, updatedAt: new Date() })
    .where(eq(indexnowKeys.projectId, projectId));
}
