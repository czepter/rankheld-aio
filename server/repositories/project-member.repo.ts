import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectMembers } from "#server/db/schema.postgres";

export type ProjectMemberRow = typeof projectMembers.$inferSelect;

export async function findByProjectAndUser(
  projectId: number,
  userId: string,
): Promise<ProjectMemberRow | null> {
  const rows = await db
    .select()
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, userId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
