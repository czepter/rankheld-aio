/**
 * What a person may do with a team itself (ADR-013). A second table next to
 * shared/utils/project-capabilities.ts: what a team role permits inside a
 * property is decided there, as for a member of that property. The team owner
 * is `teams.user_id`, never a row of `team_members`.
 */
import type { ProjectRole } from "./project-capabilities";

export const TEAM_CAPABILITIES = [
  /** See the team, its members and its properties. */
  "team.read",
  /** Rename, delete, invite, change a role, remove a person, assign properties. */
  "team.manage",
] as const;

export type TeamCapability = (typeof TEAM_CAPABILITIES)[number];

/** The same three words as in a property: the owner and the two member roles. */
export type TeamRole = ProjectRole;

export const TEAM_ROLE_CAPABILITIES: Readonly<
  Record<TeamRole, ReadonlySet<TeamCapability>>
> = {
  owner: new Set(TEAM_CAPABILITIES),
  editor: new Set<TeamCapability>(["team.read"]),
  viewer: new Set<TeamCapability>(["team.read"]),
};

export function roleHasTeamCapability(
  role: TeamRole,
  capability: TeamCapability,
): boolean {
  return TEAM_ROLE_CAPABILITIES[role].has(capability);
}
