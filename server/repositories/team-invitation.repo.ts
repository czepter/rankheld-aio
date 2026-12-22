import { and, count, desc, eq, gt, gte, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  teamInvitations,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";

export type TeamInvitationRow = typeof teamInvitations.$inferSelect;

export type NewTeamInvitation = {
  teamId: number;
  email: string;
  role: "editor" | "viewer";
  tokenSha256: string;
  expiresAt: Date;
  invitedBy: string;
};

/**
 * Stores an invitation and ends every earlier open one for the same address in
 * the team, in one transaction. The team row is locked, so two invitations at
 * once leave one open. Null when the team is gone.
 */
export async function insertReplacingOpen(
  values: NewTeamInvitation,
  now: Date,
): Promise<TeamInvitationRow | null> {
  return db.transaction(async (tx) => {
    const [team] = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.id, values.teamId))
      .for("update");
    if (!team) return null;
    await tx
      .update(teamInvitations)
      .set({ revokedAt: now })
      .where(
        and(
          eq(teamInvitations.teamId, values.teamId),
          eq(teamInvitations.email, values.email),
          isNull(teamInvitations.usedAt),
          isNull(teamInvitations.revokedAt),
        ),
      );
    const rows = await tx
      .insert(teamInvitations)
      .values({ ...values, createdAt: now })
      .returning();
    return rows[0]!;
  });
}

/** Invitations a team created since `since`, revoked ones included. */
export async function countCreatedSince(
  teamId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        gte(teamInvitations.createdAt, since),
      ),
    );
  return row?.total ?? 0;
}

export async function listByTeam(
  teamId: number,
  limit: number,
): Promise<TeamInvitationRow[]> {
  return db
    .select()
    .from(teamInvitations)
    .where(eq(teamInvitations.teamId, teamId))
    .orderBy(desc(teamInvitations.createdAt), desc(teamInvitations.id))
    .limit(limit);
}

export async function findByCuidAndTeam(
  teamId: number,
  cuid: string,
): Promise<TeamInvitationRow | null> {
  const rows = await db
    .select()
    .from(teamInvitations)
    .where(
      and(eq(teamInvitations.teamId, teamId), eq(teamInvitations.cuid, cuid)),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Ends an invitation that is neither used nor revoked. Null when it was neither. */
export async function revokeOpen(
  teamId: number,
  cuid: string,
  now: Date,
): Promise<TeamInvitationRow | null> {
  const rows = await db
    .update(teamInvitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        eq(teamInvitations.cuid, cuid),
        isNull(teamInvitations.usedAt),
        isNull(teamInvitations.revokedAt),
      ),
    )
    .returning();
  return rows[0] ?? null;
}

export async function findByTokenSha256(
  tokenSha256: string,
): Promise<TeamInvitationRow | null> {
  const rows = await db
    .select()
    .from(teamInvitations)
    .where(eq(teamInvitations.tokenSha256, tokenSha256))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Uses up an open invitation and makes its person a member, in one
 * transaction. Null when the invitation is no longer open or the team is gone.
 *
 * The team row is locked `FOR SHARE` before the invitation is touched. Deleting
 * the team and removing a member lock it `FOR UPDATE`, so they run wholly
 * before or wholly after this; the same order (team, then invitation) keeps a
 * delete, whose cascade reaches the invitation, from deadlocking with it.
 */
export async function claimOpen(args: {
  invitationId: number;
  teamId: number;
  userId: string;
  now: Date;
}): Promise<{ memberAdded: boolean } | null> {
  return db.transaction(async (tx) => {
    const [team] = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.id, args.teamId))
      .for("share");
    if (!team) return null;

    const claimed = await tx
      .update(teamInvitations)
      .set({ usedAt: args.now })
      .where(
        and(
          eq(teamInvitations.id, args.invitationId),
          isNull(teamInvitations.usedAt),
          isNull(teamInvitations.revokedAt),
          gt(teamInvitations.expiresAt, args.now),
        ),
      )
      .returning();
    const invitation = claimed[0];
    if (!invitation) return null;

    const added = await tx
      .insert(teamMembers)
      .values({
        teamId: invitation.teamId,
        userId: args.userId,
        role: invitation.role,
        invitedBy: invitation.invitedBy,
        createdAt: args.now,
      })
      .onConflictDoNothing({
        target: [teamMembers.teamId, teamMembers.userId],
      })
      .returning({ id: teamMembers.id });
    return { memberAdded: added.length > 0 };
  });
}
