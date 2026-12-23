import { and, asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { teamMembers, user } from "#server/db/schema.postgres";

export type TeamMemberRow = typeof teamMembers.$inferSelect;

export type TeamMemberWithUser = TeamMemberRow & {
  userName: string;
  userEmail: string;
};

/** Everyone but the owner, oldest first, with the name and address to show. */
export async function listByTeam(
  teamId: number,
): Promise<TeamMemberWithUser[]> {
  const rows = await db
    .select({
      member: teamMembers,
      userName: user.name,
      userEmail: user.email,
    })
    .from(teamMembers)
    .innerJoin(user, eq(user.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(asc(teamMembers.createdAt), asc(teamMembers.id));
  return rows.map((row) => ({
    ...row.member,
    userName: row.userName,
    userEmail: row.userEmail,
  }));
}

export async function findByTeamAndUser(
  teamId: number,
  userId: string,
): Promise<TeamMemberRow | null> {
  const rows = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByCuidAndTeam(
  teamId: number,
  memberCuid: string,
): Promise<TeamMemberRow | null> {
  const rows = await db
    .select()
    .from(teamMembers)
    .where(
      and(eq(teamMembers.teamId, teamId), eq(teamMembers.cuid, memberCuid)),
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
    .update(teamMembers)
    .set({ role })
    .where(eq(teamMembers.id, id))
    .returning({ id: teamMembers.id });
  return rows.length > 0;
}
