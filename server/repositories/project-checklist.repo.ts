import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectChecklists } from "#server/db/schema.postgres";

export async function findChecked(projectId: number): Promise<string[]> {
  const [row] = await db
    .select({ checked: projectChecklists.checked })
    .from(projectChecklists)
    .where(eq(projectChecklists.projectId, projectId));
  return row?.checked ?? [];
}

export async function saveChecked(
  projectId: number,
  checked: string[],
): Promise<void> {
  await db
    .insert(projectChecklists)
    .values({ projectId, checked })
    .onConflictDoUpdate({
      target: projectChecklists.projectId,
      set: { checked, updatedAt: new Date() },
    });
}
