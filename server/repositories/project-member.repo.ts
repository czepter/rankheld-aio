import { and, asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectMembers, user } from "#server/db/schema.postgres";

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

export type ProjectMemberWithUser = ProjectMemberRow & {
  userName: string;
  userEmail: string;
};

/** Everyone but the owner, oldest first, with the name and address to show. */
export async function listByProject(
  projectId: number,
): Promise<ProjectMemberWithUser[]> {
  const rows = await db
    .select({
      member: projectMembers,
      userName: user.name,
      userEmail: user.email,
    })
    .from(projectMembers)
    .innerJoin(user, eq(user.id, projectMembers.userId))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(asc(projectMembers.createdAt), asc(projectMembers.id));
  return rows.map((row) => ({
    ...row.member,
    userName: row.userName,
    userEmail: row.userEmail,
  }));
}

export async function findByCuidAndProject(
  projectId: number,
  memberCuid: string,
): Promise<ProjectMemberRow | null> {
  const rows = await db
    .select()
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.cuid, memberCuid),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Sets the role of one member row. Returns false when the row is gone. */
export async function updateRole(
  id: number,
  role: "editor" | "viewer",
): Promise<boolean> {
  const rows = await db
    .update(projectMembers)
    .set({ role })
    .where(eq(projectMembers.id, id))
    .returning({ id: projectMembers.id });
  return rows.length > 0;
}
