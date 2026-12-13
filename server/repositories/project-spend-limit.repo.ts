import { eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { projectSpendLimits } from "#server/db/schema.postgres";

/** `monthlyUsd: null` is a row that says "explicitly unlimited". */
export type ProjectSpendLimitRow = {
  projectId: number;
  monthlyUsd: number | null;
};

export async function findByProjectIds(
  projectIds: number[],
): Promise<ProjectSpendLimitRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select({
      projectId: projectSpendLimits.projectId,
      monthlyUsd: projectSpendLimits.monthlyUsd,
    })
    .from(projectSpendLimits)
    .where(inArray(projectSpendLimits.projectId, projectIds));
}

export async function upsert(
  projectId: number,
  monthlyUsd: number | null,
  updatedBy: string | null,
): Promise<void> {
  await db
    .insert(projectSpendLimits)
    .values({ projectId, monthlyUsd, updatedBy })
    .onConflictDoUpdate({
      target: projectSpendLimits.projectId,
      set: { monthlyUsd, updatedBy, updatedAt: new Date() },
    });
}

/** "inherit": the project follows the instance default again. */
export async function remove(projectId: number): Promise<void> {
  await db
    .delete(projectSpendLimits)
    .where(eq(projectSpendLimits.projectId, projectId));
}
