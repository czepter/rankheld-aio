import * as changeRepo from "#server/repositories/team-access-change.repo";
import * as teamRepo from "#server/repositories/team.repo";
import { ServiceError } from "#server/services/errors";

import { requireTeamAccess } from "./access";
import { assertTeamsEnabled } from "./gate";
import { closeStreams } from "./revoked-streams";

import type { ProjectRole } from "~~/shared/utils/project-capabilities";
import type { RevocationDeps } from "./revoked-streams";

/** Teams one person may own. */
export const TEAMS_PER_OWNER = 10;
export const TEAM_NAME_MAX = 80;
/** Properties one call may put into a team or take out of it. */
export const PROPERTIES_PER_CALL = 50;

export type TeamView = {
  cuid: string;
  name: string;
  /** The caller's own role: `owner`, `editor` or `viewer`. */
  role: ProjectRole;
  ownerName: string;
  /** Everyone in the team, the owner included. */
  memberCount: number;
  propertyCount: number;
};

export type TeamProperty = { cuid: string; name: string; domain: string };

export type TeamDetail = TeamView & { properties: TeamProperty[] };

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > TEAM_NAME_MAX) {
    throw new ServiceError(400, "Invalid team name", {
      code: "invalid_team_name",
      max: TEAM_NAME_MAX,
    });
  }
  return trimmed;
}

async function toViews(
  rows: readonly teamRepo.TeamWithRole[],
): Promise<TeamView[]> {
  const facts = await teamRepo.factsByIds(rows.map((row) => row.team.id));
  return rows.map(({ team, role }) => {
    const fact = facts.get(team.id);
    return {
      cuid: team.cuid,
      name: team.name,
      role,
      ownerName: fact?.ownerName ?? "",
      memberCount: (fact?.members ?? 0) + 1,
      propertyCount: fact?.properties ?? 0,
    };
  });
}

/** The teams the person owns or is in, oldest first. */
export async function listTeams(
  userId: string,
): Promise<{ teams: TeamView[] }> {
  await assertTeamsEnabled();
  return { teams: await toViews(await teamRepo.listForUser(userId)) };
}

export async function createTeam(
  userId: string,
  name: string,
): Promise<{ team: TeamView }> {
  await assertTeamsEnabled();
  const team = await teamRepo.insertWithinLimit(
    { userId, name: cleanName(name) },
    TEAMS_PER_OWNER,
  );
  if (!team) {
    throw new ServiceError(409, "Team limit reached", {
      code: "team_limit",
      limit: TEAMS_PER_OWNER,
    });
  }
  const [view] = await toViews([{ team, role: "owner" }]);
  return { team: view! };
}

export async function getTeam(
  userId: string,
  teamCuid: string,
): Promise<{ team: TeamDetail }> {
  await assertTeamsEnabled();
  const access = await requireTeamAccess(userId, teamCuid, "team.read");
  const [views, properties] = await Promise.all([
    toViews([access]),
    teamRepo.listProperties(access.team.id),
  ]);
  return {
    team: {
      ...views[0]!,
      properties: properties.map((property) => ({
        cuid: property.cuid,
        name: property.name,
        domain: property.rootUrl,
      })),
    },
  };
}

const teamGone = () =>
  new ServiceError(404, "Team not found", { code: "team_not_found" });

export async function renameTeam(
  userId: string,
  teamCuid: string,
  name: string,
  deps: RevocationDeps = {},
): Promise<{ team: TeamView }> {
  await assertTeamsEnabled();
  const { team, role } = await requireTeamAccess(
    userId,
    teamCuid,
    "team.manage",
  );
  const renamed = await teamRepo.rename(
    team.id,
    cleanName(name),
    (deps.now ?? (() => new Date()))(),
  );
  if (!renamed) throw teamGone();
  const [view] = await toViews([{ team: renamed, role }]);
  return { team: view! };
}

/** Deletes a team. Its properties stay with their owner. */
export async function deleteTeam(
  userId: string,
  teamCuid: string,
  deps: RevocationDeps = {},
): Promise<{ deleted: true }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  const result = await changeRepo.deleteTeam({
    teamId: team.id,
    now: (deps.now ?? (() => new Date()))(),
  });
  if (!result) throw teamGone();
  await closeStreams(result.lost, deps);
  return { deleted: true };
}

function assertPropertyCount(projectCuids: readonly string[]): void {
  if (projectCuids.length < 1 || projectCuids.length > PROPERTIES_PER_CALL) {
    throw new ServiceError(400, "Invalid number of properties", {
      code: "invalid_property_count",
      max: PROPERTIES_PER_CALL,
    });
  }
}

async function finishPropertyChange(
  result: changeRepo.PropertyChange,
  deps: RevocationDeps,
): Promise<number> {
  if (!result.ok) {
    throw result.reason === "team_gone"
      ? teamGone()
      : new ServiceError(404, "Property not found", {
          code: "property_not_found",
        });
  }
  await closeStreams(result.lost, deps);
  return result.changed;
}

/**
 * Puts own properties into an own team, all or none. A property in another team
 * moves, and that team's access to it ends. A property the caller does not own
 * is 404, whoever's it is.
 */
export async function addTeamProperties(
  userId: string,
  teamCuid: string,
  projectCuids: readonly string[],
  deps: RevocationDeps = {},
): Promise<{ added: number }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  assertPropertyCount(projectCuids);
  const result = await changeRepo.assignProperties({
    teamId: team.id,
    ownerId: userId,
    projectCuids,
    now: (deps.now ?? (() => new Date()))(),
  });
  return { added: await finishPropertyChange(result, deps) };
}

/** Takes properties out of the team, all or none. */
export async function removeTeamProperties(
  userId: string,
  teamCuid: string,
  projectCuids: readonly string[],
  deps: RevocationDeps = {},
): Promise<{ removed: number }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  assertPropertyCount(projectCuids);
  const result = await changeRepo.removeProperties({
    teamId: team.id,
    projectCuids,
    now: (deps.now ?? (() => new Date()))(),
  });
  return { removed: await finishPropertyChange(result, deps) };
}
