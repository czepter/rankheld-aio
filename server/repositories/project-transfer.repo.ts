import { and, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectMembers, projects } from "#server/db/schema.postgres";
import { releaseProviderLinks } from "#server/repositories/project-member-removal.repo";
import { revokeOpen } from "#server/repositories/project-share-link.repo";

export type OwnershipTransfer =
  | {
      transferred: true;
      /** Provider links of the project that ran over the old owner's login. */
      connectionsReleased: number;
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
 *    has to be made again;
 * 5. provider links that ran over the old owner's own login are released, the
 *    new owner connects again;
 * 6. open share links are revoked: the new owner did not publish them.
 *
 * Nobody loses access, only roles change, so no event stream is closed.
 */
export async function transferOwnership(input: {
  projectId: number;
  fromUserId: string;
  toUserId: string;
}): Promise<OwnershipTransfer> {
  const { projectId, fromUserId, toUserId } = input;
  return db.transaction(async (tx) => {
    for (const userId of [fromUserId, toUserId].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    }

    const [locked] = await tx
      .select({ userId: projects.userId })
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

    await tx
      .update(projects)
      .set({ userId: toUserId, mailsEnabled: true })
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
    await revokeOpen(tx, projectId, new Date());
    return { transferred: true, connectionsReleased };
  });
}
