import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { UserUsageResponse } from "~~/shared/types/user-usage";

/**
 * Plain counts over all of a user's properties. There is no plan or limit to
 * compare them with.
 */
export async function getUserUsage(userId: string): Promise<UserUsageResponse> {
  const projectIds = (await projectRepo.listOwnedByUser(userId)).map(
    (project) => project.id,
  );
  if (projectIds.length === 0) return { trackedKeywords: 0, pages: 0 };

  const [trackedKeywords, pages] = await Promise.all([
    trackedKeywordRepo.countActiveByProjectIds(projectIds),
    pageRepo.countByProjectIds(projectIds),
  ]);

  return { trackedKeywords, pages };
}
