import { and, count, desc, eq, gte, isNull } from "drizzle-orm";

import { db } from "#server/db";
import { projectInvitations } from "#server/db/schema.postgres";

export type ProjectInvitationRow = typeof projectInvitations.$inferSelect;

export type NewProjectInvitation = {
  projectId: number;
  email: string;
  role: "editor" | "viewer";
  tokenSha256: string;
  expiresAt: Date;
  invitedBy: string;
};

/**
 * Stores an invitation and ends every earlier open one for the same address in
 * the project, in one transaction: inviting again replaces, it does not stack.
 */
export async function insertReplacingOpen(
  values: NewProjectInvitation,
  now: Date,
): Promise<ProjectInvitationRow> {
  return db.transaction(async (tx) => {
    await tx
      .update(projectInvitations)
      .set({ revokedAt: now })
      .where(
        and(
          eq(projectInvitations.projectId, values.projectId),
          eq(projectInvitations.email, values.email),
          isNull(projectInvitations.usedAt),
          isNull(projectInvitations.revokedAt),
        ),
      );
    const rows = await tx
      .insert(projectInvitations)
      .values({ ...values, createdAt: now })
      .returning();
    return rows[0]!;
  });
}

/** Invitations a project created since `since`, revoked ones included. */
export async function countCreatedSince(
  projectId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(projectInvitations)
    .where(
      and(
        eq(projectInvitations.projectId, projectId),
        gte(projectInvitations.createdAt, since),
      ),
    );
  return row?.total ?? 0;
}

export async function listByProject(
  projectId: number,
  limit: number,
): Promise<ProjectInvitationRow[]> {
  return db
    .select()
    .from(projectInvitations)
    .where(eq(projectInvitations.projectId, projectId))
    .orderBy(desc(projectInvitations.createdAt), desc(projectInvitations.id))
    .limit(limit);
}

export async function findByCuidAndProject(
  projectId: number,
  cuid: string,
): Promise<ProjectInvitationRow | null> {
  const rows = await db
    .select()
    .from(projectInvitations)
    .where(
      and(
        eq(projectInvitations.projectId, projectId),
        eq(projectInvitations.cuid, cuid),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Ends an invitation that is neither used nor revoked. Null when it was neither. */
export async function revokeOpen(
  projectId: number,
  cuid: string,
  now: Date,
): Promise<ProjectInvitationRow | null> {
  const rows = await db
    .update(projectInvitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(projectInvitations.projectId, projectId),
        eq(projectInvitations.cuid, cuid),
        isNull(projectInvitations.usedAt),
        isNull(projectInvitations.revokedAt),
      ),
    )
    .returning();
  return rows[0] ?? null;
}
