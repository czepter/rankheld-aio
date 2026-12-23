/*
 * The changes of a team that move access: a member goes, a property enters or
 * leaves, the team is deleted. Each is one transaction that takes the source of
 * access away and then calls `cleanUpLostAccess` (ADR-013).
 *
 * Lock order, the same everywhere so that none of them can deadlock:
 *
 *   1. team rows (`FOR UPDATE`, ascending id);
 *   2. property rows (`FOR UPDATE`, ascending id);
 *   3. the advisory lock per person inside `cleanUpLostAccess` (sorted).
 *
 * The team lock serialises these with each other and with accepting an
 * invitation (`FOR SHARE`, team-invitation.repo.ts). The hand-over of a
 * property (project-transfer.repo.ts) takes its budget locks, then the
 * property row, then the person locks, and never a team row, so it shares only
 * steps 2 and 3, in the same order. Removing a member of a property
 * (project-member-removal.repo.ts) takes no team and no property lock, only its
 * own member row and step 3.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  projects,
  teamInvitations,
  teamMembers,
  teams,
  user,
} from "#server/db/schema.postgres";
import { cleanUpLostAccess } from "#server/repositories/project-member-removal.repo";

import type { AccessPair } from "#server/repositories/project-member-removal.repo";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockTeam(tx: Tx, teamId: number): Promise<boolean> {
  const rows = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.id, teamId))
    .for("update");
  return rows.length > 0;
}

/**
 * Every team of the owner, so that the team a property moves away from is
 * locked as well as the one it moves to, whichever those turn out to be.
 */
async function lockOwnTeams(tx: Tx, userId: string): Promise<number[]> {
  const rows = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.userId, userId))
    .orderBy(asc(teams.id))
    .for("update");
  return rows.map((row) => row.id);
}

/** Every member of these teams, paired with the properties of their team. */
async function pairsOf(
  tx: Tx,
  moved: readonly { id: number; teamId: number | null }[],
): Promise<AccessPair[]> {
  const teamIds = [
    ...new Set(
      moved.flatMap((row) => (row.teamId === null ? [] : [row.teamId])),
    ),
  ];
  if (teamIds.length === 0) return [];
  const members = await tx
    .select({ teamId: teamMembers.teamId, userId: teamMembers.userId })
    .from(teamMembers)
    .where(inArray(teamMembers.teamId, teamIds));
  return moved.flatMap((property) =>
    members
      .filter((member) => member.teamId === property.teamId)
      .map((member) => ({ userId: member.userId, projectId: property.id })),
  );
}

export type TeamMemberRemovalResult = {
  removed: boolean;
  /** Pairs with no access left. Close their event streams. */
  lost: AccessPair[];
};

/**
 * A person leaves a team or is removed from it. Open invitations to their
 * address end with it: one of them, accepted a moment later, would let them
 * back in.
 */
export async function removeTeamMember(input: {
  teamId: number;
  userId: string;
  now: Date;
}): Promise<TeamMemberRemovalResult> {
  const { teamId, userId, now } = input;
  return db.transaction(async (tx) => {
    if (!(await lockTeam(tx, teamId))) return { removed: false, lost: [] };
    const deleted = await tx
      .delete(teamMembers)
      .where(
        and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)),
      )
      .returning({ id: teamMembers.id });
    if (deleted.length === 0) return { removed: false, lost: [] };

    const [account] = await tx
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId));
    if (account) {
      await tx
        .update(teamInvitations)
        .set({ revokedAt: now })
        .where(
          and(
            eq(teamInvitations.teamId, teamId),
            eq(teamInvitations.email, account.email.trim().toLowerCase()),
            isNull(teamInvitations.usedAt),
            isNull(teamInvitations.revokedAt),
          ),
        );
    }

    const properties = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.teamId, teamId));
    const cleanup = await cleanUpLostAccess(
      tx,
      properties.map(({ id }) => ({ userId, projectId: id })),
      now,
    );
    return { removed: true, lost: cleanup.lost };
  });
}

/**
 * Deletes a team. Its properties stay with their owner, in no team; members and
 * invitations go with it. Null when the team was already gone.
 */
export async function deleteTeam(input: {
  teamId: number;
  now: Date;
}): Promise<{ lost: AccessPair[] } | null> {
  const { teamId, now } = input;
  return db.transaction(async (tx) => {
    if (!(await lockTeam(tx, teamId))) return null;
    // Locked and then read: a property handed over meanwhile has left the team.
    const properties = await tx
      .select({ id: projects.id, teamId: projects.teamId })
      .from(projects)
      .where(eq(projects.teamId, teamId))
      .orderBy(asc(projects.id))
      .for("update");
    const pairs = await pairsOf(tx, properties);
    await tx
      .update(projects)
      .set({ teamId: null })
      .where(eq(projects.teamId, teamId));
    await tx.delete(teams).where(eq(teams.id, teamId));
    const cleanup = await cleanUpLostAccess(tx, pairs, now);
    return { lost: cleanup.lost };
  });
}

export type PropertyChange =
  | { ok: true; changed: number; lost: AccessPair[] }
  | { ok: false; reason: "team_gone" | "property_not_found" };

/**
 * Puts properties of `ownerId` into their team, all or none. A property in
 * another team moves: the access that came from the old team ends here.
 *
 * The ownership check is part of the locking read: a hand-over running at the
 * same time either finishes first, and the property is no longer found, or
 * waits and then takes it out of this team again.
 */
export async function assignProperties(input: {
  teamId: number;
  ownerId: string;
  projectCuids: readonly string[];
  now: Date;
}): Promise<PropertyChange> {
  const { teamId, ownerId, now } = input;
  const cuids = [...new Set(input.projectCuids)];
  return db.transaction(async (tx) => {
    const own = await lockOwnTeams(tx, ownerId);
    if (!own.includes(teamId)) return { ok: false, reason: "team_gone" };
    const rows = await tx
      .select({ id: projects.id, teamId: projects.teamId })
      .from(projects)
      .where(and(inArray(projects.cuid, cuids), eq(projects.userId, ownerId)))
      .orderBy(asc(projects.id))
      .for("update");
    if (rows.length !== cuids.length) {
      return { ok: false, reason: "property_not_found" };
    }

    const moved = rows.filter((row) => row.teamId !== teamId);
    if (moved.length === 0) return { ok: true, changed: 0, lost: [] };
    const pairs = await pairsOf(tx, moved);
    await tx
      .update(projects)
      .set({ teamId })
      .where(
        inArray(
          projects.id,
          moved.map((row) => row.id),
        ),
      );
    // After the update, so the access check sees the new team.
    const cleanup = await cleanUpLostAccess(tx, pairs, now);
    return { ok: true, changed: moved.length, lost: cleanup.lost };
  });
}

/** Takes properties out of the team, all or none. */
export async function removeProperties(input: {
  teamId: number;
  projectCuids: readonly string[];
  now: Date;
}): Promise<PropertyChange> {
  const { teamId, now } = input;
  const cuids = [...new Set(input.projectCuids)];
  return db.transaction(async (tx) => {
    if (!(await lockTeam(tx, teamId))) {
      return { ok: false, reason: "team_gone" };
    }
    const rows = await tx
      .select({ id: projects.id, teamId: projects.teamId })
      .from(projects)
      .where(and(inArray(projects.cuid, cuids), eq(projects.teamId, teamId)))
      .orderBy(asc(projects.id))
      .for("update");
    if (rows.length !== cuids.length) {
      return { ok: false, reason: "property_not_found" };
    }
    const pairs = await pairsOf(tx, rows);
    await tx
      .update(projects)
      .set({ teamId: null })
      .where(
        inArray(
          projects.id,
          rows.map((row) => row.id),
        ),
      );
    const cleanup = await cleanUpLostAccess(tx, pairs, now);
    return { ok: true, changed: rows.length, lost: cleanup.lost };
  });
}
