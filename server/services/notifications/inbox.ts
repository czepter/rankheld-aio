import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { resolveTeamScope } from "#server/services/teams/access";
import type {
  UserNotification,
  UserNotificationsResponse,
} from "~~/shared/types/user-notifications";

export const INBOX_EVENT_DAYS = 30;
export const INBOX_EVENT_LIMIT = 20;

/**
 * What the header's bell lists: Search Console connections that need a
 * reconnect, whatever their age, then the recent sync errors and failed SERP
 * measurements, one entry per property and kind. Nothing records what was
 * seen, so there is no unread state. When `teamCuid` is given, only that
 * team's properties are included.
 */
export async function getUserInbox(
  userId: string,
  now: Date = new Date(),
  teamCuid?: string,
): Promise<UserNotificationsResponse> {
  const teamId = await resolveTeamScope(userId, teamCuid);
  const projects = await projectRepo.listForMember(userId, teamId);
  if (projects.length === 0) return { items: [], more: false };

  const projectsById = new Map(
    projects.map((project) => [
      project.id,
      { id: project.cuid, name: project.name },
    ]),
  );
  const projectIds = [...projectsById.keys()];
  const since = new Date(now.getTime() - INBOX_EVENT_DAYS * 86_400_000);

  const [reconnects, problems] = await Promise.all([
    gscPropertyRepo.listReauthRequiredByProjectIds(projectIds, userId),
    /* One row more than listed says whether there are more. */
    syncEventRepo.summarizeProblemsByProjectIds(
      projectIds,
      since,
      INBOX_EVENT_LIMIT + 1,
    ),
  ]);

  const reauthItems = reconnects.map((row): UserNotification => ({
    kind: "reauth",
    project: projectsById.get(row.projectId)!,
    at: row.reauthRequiredAt.toISOString(),
    count: null,
  }));

  const eventItems = problems
    .slice(0, INBOX_EVENT_LIMIT)
    .map((row): UserNotification => ({
      kind: row.type === "error" ? "sync-error" : "serp-failed",
      project: projectsById.get(row.projectId)!,
      at: row.newestAt.toISOString(),
      count: row.count,
    }));

  return {
    items: [
      ...reauthItems.sort((a, b) => b.at.localeCompare(a.at)),
      ...eventItems,
    ],
    more: problems.length > INBOX_EVENT_LIMIT,
  };
}
