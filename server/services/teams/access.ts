import * as teamRepo from "#server/repositories/team.repo";
import { ServiceError } from "#server/services/errors";
import { roleHasTeamCapability } from "~~/shared/utils/team-capabilities";

import { assertTeamsEnabled } from "./gate";

import type { TeamCapability } from "~~/shared/utils/team-capabilities";

/**
 * The door into a team (ADR-013), the counterpart of `requireProjectAccess`.
 * Read on every request, never cached. A team that does not exist and one the
 * person is not in are both 404; being in it without the capability is 403
 * `forbidden_role`.
 */
export async function requireTeamAccess(
  userId: string,
  teamCuid: string,
  capability: TeamCapability,
): Promise<teamRepo.TeamWithRole> {
  const access = await teamRepo.findAccessByCuid(teamCuid, userId);
  if (!access) {
    throw new ServiceError(404, "Team not found", { code: "team_not_found" });
  }
  if (!roleHasTeamCapability(access.role, capability)) {
    throw new ServiceError(403, "Forbidden", {
      code: "forbidden_role",
      capability,
    });
  }
  return access;
}

/**
 * Resolves an optional team filter to its internal id after checking that teams
 * are enabled and the caller has read access to that team. Returns `undefined`
 * when no team filter was requested.
 */
export async function resolveTeamScope(
  userId: string,
  teamCuid?: string,
): Promise<number | undefined> {
  if (!teamCuid) return undefined;
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.read");
  return team.id;
}
