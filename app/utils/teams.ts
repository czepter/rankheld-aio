/**
 * What the team pages and the team switcher show, mirroring TeamView and
 * TeamDetail in server/services/teams/teams.ts.
 */
import type { ProjectSummary } from "~/composables/useProjectData";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

export const TEAM_NAME_MAX = 80;
export const PROPERTIES_PER_CALL = 50;

export type Team = {
  cuid: string;
  name: string;
  /** The caller's own role. */
  role: ProjectRole;
  ownerName: string;
  memberCount: number;
  propertyCount: number;
};

export type TeamProperty = { cuid: string; name: string; domain: string };
export type TeamDetail = Team & { properties: TeamProperty[] };

/** The team each person chose last, by user id. Kept in a cookie. */
export type TeamChoices = Record<string, string>;

/* A shared browser is used by few people; the cookie stays small. */
const CHOICES_KEPT = 5;

/** `null` is "all properties" and forgets the entry. */
export function withChoice(
  choices: TeamChoices,
  userId: string,
  teamCuid: string | null,
): TeamChoices {
  const others = Object.entries(choices).filter(([id]) => id !== userId);
  const next = teamCuid
    ? [...others, [userId, teamCuid] as [string, string]]
    : others;
  return Object.fromEntries(next.slice(-CHOICES_KEPT));
}

/** The chosen team, or null when nothing is chosen or it is gone. */
export function chosenTeam(
  teams: readonly Team[],
  choices: TeamChoices,
  userId: string | null,
): Team | null {
  const cuid = userId ? choices[userId] : undefined;
  return teams.find((team) => team.cuid === cuid) ?? null;
}

export function inTeam(
  projects: readonly ProjectSummary[],
  team: Pick<Team, "cuid"> | null,
): ProjectSummary[] {
  return team
    ? projects.filter((project) => project.team?.cuid === team.cuid)
    : [...projects];
}

/** Where "Team" leads: the chosen one, the only one, or the list of them. */
export function teamPath(teams: readonly Team[], chosen: Team | null): string {
  const target = chosen ?? (teams.length === 1 ? teams[0] : null);
  return target ? `/team/${target.cuid}` : "/team";
}

/** The sentence for an error code of the team API; `teams.error.*` in i18n. */
const ERROR_KEYS = new Set([
  "team_not_found",
  "forbidden_role",
  "invalid_team_name",
  "team_limit",
  "invalid_property_count",
  "property_not_found",
  "member_not_found",
  "owner_cannot_leave",
  "already_member",
  "invitation_limit",
  "invitation_used",
]);

export function teamErrorKey(code: string | null | undefined): string {
  return `teams.error.${code && ERROR_KEYS.has(code) ? code : "failed"}`;
}
