import * as memberRepo from "#server/repositories/project-member.repo";
import * as removalRepo from "#server/repositories/project-member-removal.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as transferRepo from "#server/repositories/project-transfer.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import { publishMembershipRevoked } from "#server/services/events/project-events";
import { requireProjectAccess } from "#server/services/projects/access";

import { assertTeamsEnabled } from "./gate";

import type { MemberRemoval } from "#server/repositories/project-member-removal.repo";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

export type MemberView = {
  /** Null for the owner, who is not a member row. */
  cuid: string | null;
  name: string;
  email: string;
  role: ProjectRole;
  joinedAt: string | null;
  isSelf: boolean;
};

export type MemberList = {
  /** The caller's own role in the project. */
  role: ProjectRole;
  members: MemberView[];
};

export type MemberDeps = {
  now?: () => Date;
  /** Closes open event streams of the person; replaced in tests. */
  publishRevoked?: typeof publishMembershipRevoked;
};

/**
 * Everyone in a project, the owner first. Any role that can read the project
 * may see who else is in it (`project.read`); 404 while teams are off.
 */
export async function listMembers(
  userId: string,
  projectCuid: string,
): Promise<MemberList> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const [access, owner, rows] = await Promise.all([
    // Not the caller's row in the list: a team gives access without one, or a
    // higher role than the row says (ADR-013).
    projectRepo.findAccessByCuid(projectCuid, userId),
    userRepo.findById(project.userId),
    memberRepo.listByProject(project.id),
  ]);
  const members: MemberView[] = [
    {
      cuid: null,
      name: owner?.name ?? "",
      email: owner?.email ?? "",
      role: "owner",
      joinedAt: null,
      isSelf: project.userId === userId,
    },
    ...rows.map((row) => ({
      cuid: row.cuid,
      name: row.userName,
      email: row.userEmail,
      role: row.role,
      joinedAt: row.createdAt.toISOString(),
      isSelf: row.userId === userId,
    })),
  ];
  return { role: access?.role ?? "viewer", members };
}

async function findMemberOrThrow(
  project: { id: number; userId: string },
  memberCuid: string,
) {
  const member = await memberRepo.findByCuidAndProject(project.id, memberCuid);
  if (!member) {
    throw new ServiceError(404, "Member not found", {
      code: "member_not_found",
    });
  }
  // The owner is never a member row; this keeps it true if data ever says otherwise.
  if (member.userId === project.userId) {
    throw new ServiceError(409, "The owner cannot be changed", {
      code: "owner_protected",
    });
  }
  return member;
}

/** Changes a member's role. Owner only (`members.manage`). */
export async function changeMemberRole(
  userId: string,
  projectCuid: string,
  memberCuid: string,
  role: "editor" | "viewer",
): Promise<{ cuid: string; role: "editor" | "viewer" }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "members.manage",
  );
  const member = await findMemberOrThrow(project, memberCuid);
  if (!(await memberRepo.updateRole(member.id, role))) {
    throw new ServiceError(404, "Member not found", {
      code: "member_not_found",
    });
  }
  return { cuid: member.cuid, role };
}

async function endMembership(
  project: { id: number },
  targetUserId: string,
  deps: MemberDeps,
): Promise<MemberRemoval> {
  const now = (deps.now ?? (() => new Date()))();
  const result = await removalRepo.removeMember({
    projectId: project.id,
    userId: targetUserId,
    now,
  });
  if (!result.removed) {
    throw new ServiceError(404, "Member not found", {
      code: "member_not_found",
    });
  }
  // After the commit: whoever still holds a stream open is shut out now. Not
  // while a team still gives the person the project.
  if (result.accessEnded) {
    await (deps.publishRevoked ?? publishMembershipRevoked)(
      project.id,
      targetUserId,
    );
  }
  return result;
}

/** Removes a member. Owner only (`members.manage`); the owner cannot be removed. */
export async function removeMember(
  userId: string,
  projectCuid: string,
  memberCuid: string,
  deps: MemberDeps = {},
): Promise<{ removed: true }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "members.manage",
  );
  const member = await findMemberOrThrow(project, memberCuid);
  await endMembership(project, member.userId, deps);
  return { removed: true };
}

/**
 * A member leaves the project. Editor and viewer may; the owner may not
 * (409), the project would be left without one.
 */
export async function leaveProject(
  userId: string,
  projectCuid: string,
  deps: MemberDeps = {},
): Promise<{ left: true }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  if (project.userId === userId) {
    throw new ServiceError(409, "The owner cannot leave the project", {
      code: "owner_cannot_leave",
    });
  }
  await endMembership(project, userId, deps);
  return { left: true };
}

/**
 * The owner hands the project to one of its members (ADR-012 §5, D4). The new
 * owner is `projects.user_id` afterwards and carries the costs, the old owner
 * becomes editor. Google, Bing and analytics links that ran over the old
 * owner's login are released; the new owner connects again. A project in a team
 * leaves it (ADR-013). Only the owner
 * (`project.delete`); a viewer may be chosen too.
 */
export async function transferProject(
  userId: string,
  projectCuid: string,
  memberCuid: string,
  deps: MemberDeps = {},
): Promise<{ transferred: true; connectionsReleased: number }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.delete",
  );
  const member = await findMemberOrThrow(project, memberCuid);
  const result = await transferRepo.transferOwnership({
    projectId: project.id,
    fromUserId: project.userId,
    toUserId: member.userId,
    now: (deps.now ?? (() => new Date()))(),
  });
  if (!result.transferred) {
    throw result.reason === "owner_changed"
      ? new ServiceError(409, "The project has a new owner", {
          code: "owner_changed",
        })
      : new ServiceError(404, "Member not found", { code: "member_not_found" });
  }
  // The project left its team: shut out whoever had it only that way.
  for (const lostUserId of result.lostAccessUserIds) {
    await (deps.publishRevoked ?? publishMembershipRevoked)(
      project.id,
      lostUserId,
    );
  }
  return {
    transferred: true,
    connectionsReleased: result.connectionsReleased,
  };
}
