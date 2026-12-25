import { and, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  projectMembers,
  projects,
  teamMembers,
} from "#server/db/schema.postgres";
import {
  cleanUpLostAccess,
  releaseProviderLinks,
} from "#server/repositories/project-member-removal.repo";
import { revokeOpen } from "#server/repositories/project-share-link.repo";

export type OwnershipTransfer =
  | {
      transferred: true;
      /**
       * Provider links released: those over the old owner's login, and over
       * the login of anyone who lost the project with its team.
       */
      connectionsReleased: number;
      /** Team members who had the project only through the team. */
      lostAccessUserIds: string[];
    }
  /** The project no longer belongs to the person who started the hand-over. */
  | { transferred: false; reason: "owner_changed" }
  /** The chosen person is no member any more. */
  | { transferred: false; reason: "member_gone" };

/**
 * Hands a project to one of its members (ADR-012 §5, D4), in one transaction:
 *
 * 1. both budget locks are taken (in a fixed order, so two transfers cannot
 *    deadlock), because the project moves from one owner's forecast to the
 *    other's;
 * 2. the project row is locked `FOR UPDATE` and its owner re-read, so a second
 *    hand-over started at the same time finds a changed owner and stops;
 * 3. the new owner's membership row goes, the old owner gets one as editor;
 * 4. `projects.user_id` is swapped and the mail switch is back on: the new
 *    owner did not choose to be muted, and needs the notice that a connection
 *    has to be made again. The project leaves its team (ADR-013), because the
 *    new owner does not own that team;
 * 5. provider links that ran over the old owner's own login are released, the
 *    new owner connects again;
 * 6. whoever reached the project only through that team loses it, with the
 *    same cleanup as a removal (`cleanUpLostAccess`). The caller closes their
 *    event streams. Everyone else only changes role;
 * 7. open share links are revoked: the new owner did not publish them.
 */
export async function transferOwnership(input: {
  projectId: number;
  fromUserId: string;
  toUserId: string;
  now: Date;
}): Promise<OwnershipTransfer> {
  const { projectId, fromUserId, toUserId, now } = input;
  return db.transaction(async (tx) => {
    for (const userId of [fromUserId, toUserId].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    }

    const [locked] = await tx
      .select({ userId: projects.userId, teamId: projects.teamId })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for("update");
    if (!locked || locked.userId !== fromUserId) {
      return { transferred: false, reason: "owner_changed" };
    }

    const removed = await tx
      .delete(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(projectMembers.userId, toUserId),
        ),
      )
      .returning({ id: projectMembers.id });
    if (removed.length === 0) {
      return { transferred: false, reason: "member_gone" };
    }

    /* The weekly report setting belongs to the owner, so a new owner starts
       with the report on. */
    await tx
      .update(projects)
      .set({
        userId: toUserId,
        teamId: null,
        mailsEnabled: true,
        weeklyReportEnabled: true,
      })
      .where(eq(projects.id, projectId));
    await tx.insert(projectMembers).values({
      projectId,
      userId: fromUserId,
      role: "editor",
      invitedBy: toUserId,
    });

    const connectionsReleased = await releaseProviderLinks(
      tx,
      projectId,
      fromUserId,
    );
    await revokeOpen(tx, projectId, now);
    // After the update, so the access check sees a project without a team.
    const inTeam =
      locked.teamId === null
        ? []
        : await tx
            .select({ userId: teamMembers.userId })
            .from(teamMembers)
            .where(eq(teamMembers.teamId, locked.teamId));
    const cleanup = await cleanUpLostAccess(
      tx,
      inTeam.map(({ userId }) => ({ userId, projectId })),
      now,
    );
    return {
      transferred: true,
      connectionsReleased: connectionsReleased + cleanup.connectionsReleased,
      lostAccessUserIds: cleanup.lost.map((pair) => pair.userId),
    };
  });
}
