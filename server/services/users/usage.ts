import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { resolveTeamScope } from "#server/services/teams/access";
import type { UserUsageResponse } from "~~/shared/types/user-usage";

/**
 * Plain counts over a user's properties, or over the properties of one team
 * when `teamCuid` is given. There is no plan or limit to compare them with.
 */
export async function getUserUsage(
  userId: string,
  teamCuid?: string,
): Promise<UserUsageResponse> {
  const teamId = await resolveTeamScope(userId, teamCuid);
  const projects =
    teamId !== undefined
      ? await projectRepo.listForMember(userId, teamId)
      : await projectRepo.listOwnedByUser(userId);
  const projectIds = projects.map((project) => project.id);
  if (projectIds.length === 0) return { trackedKeywords: 0, pages: 0 };

  const [trackedKeywords, pages] = await Promise.all([
    trackedKeywordRepo.countActiveByProjectIds(projectIds),
    pageRepo.countByProjectIds(projectIds),
  ]);

  return { trackedKeywords, pages };
}
