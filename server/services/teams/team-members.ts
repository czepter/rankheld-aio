import * as changeRepo from "#server/repositories/team-access-change.repo";
import * as teamMemberRepo from "#server/repositories/team-member.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";

import { requireTeamAccess } from "./access";
import { assertTeamsEnabled } from "./gate";
import { closeStreams } from "./revoked-streams";

import type { ProjectRole } from "~~/shared/utils/project-capabilities";
import type { RevocationDeps } from "./revoked-streams";

export type TeamMemberView = {
  /** Null for the owner, who is not a member row. */
  cuid: string | null;
  name: string;
  email: string;
  role: ProjectRole;
  joinedAt: string | null;
  isSelf: boolean;
};

export type TeamMemberList = {
  /** The caller's own role in the team. */
  role: ProjectRole;
  members: TeamMemberView[];
};

/** Everyone in a team, the owner first. */
export async function listTeamMembers(
  userId: string,
  teamCuid: string,
): Promise<TeamMemberList> {
  await assertTeamsEnabled();
  const { team, role } = await requireTeamAccess(userId, teamCuid, "team.read");
  const [owner, rows] = await Promise.all([
    userRepo.findById(team.userId),
    teamMemberRepo.listByTeam(team.id),
  ]);
  return {
    role,
    members: [
      {
        cuid: null,
        name: owner?.name ?? "",
        email: owner?.email ?? "",
        role: "owner",
        joinedAt: null,
        isSelf: team.userId === userId,
      },
      ...rows.map((row) => ({
        cuid: row.cuid,
        name: row.userName,
        email: row.userEmail,
        role: row.role,
        joinedAt: row.createdAt.toISOString(),
        isSelf: row.userId === userId,
      })),
    ],
  };
}

const memberGone = () =>
  new ServiceError(404, "Member not found", { code: "member_not_found" });

export async function changeTeamMemberRole(
  userId: string,
  teamCuid: string,
  memberCuid: string,
  role: "editor" | "viewer",
): Promise<{ cuid: string; role: "editor" | "viewer" }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  const member = await teamMemberRepo.findByCuidAndTeam(team.id, memberCuid);
  if (!member || !(await teamMemberRepo.updateRole(member.id, role))) {
    throw memberGone();
  }
  return { cuid: member.cuid, role };
}

async function endTeamMembership(
  teamId: number,
  targetUserId: string,
  deps: RevocationDeps,
): Promise<void> {
  const result = await changeRepo.removeTeamMember({
    teamId,
    userId: targetUserId,
    now: (deps.now ?? (() => new Date()))(),
  });
  if (!result.removed) throw memberGone();
  await closeStreams(result.lost, deps);
}

export async function removeTeamMember(
  userId: string,
  teamCuid: string,
  memberCuid: string,
  deps: RevocationDeps = {},
): Promise<{ removed: true }> {
  // Not behind the switch: access granted while it was on must stay revocable.
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  const member = await teamMemberRepo.findByCuidAndTeam(team.id, memberCuid);
  if (!member) throw memberGone();
  await endTeamMembership(team.id, member.userId, deps);
  return { removed: true };
}

/** A member leaves the team. The owner may not (409). Works while teams are off. */
export async function leaveTeam(
  userId: string,
  teamCuid: string,
  deps: RevocationDeps = {},
): Promise<{ left: true }> {
  // Not behind the switch, like `removeTeamMember`.
  const { team } = await requireTeamAccess(userId, teamCuid, "team.read");
  if (team.userId === userId) {
    throw new ServiceError(409, "The owner cannot leave the team", {
      code: "owner_cannot_leave",
    });
  }
  await endTeamMembership(team.id, userId, deps);
  return { left: true };
}
