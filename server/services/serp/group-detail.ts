import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "./constants";
import { buildTrackedKeywordDtos, pickLatestTwo } from "./list";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

/**
 * Relocated from the previously-inline logic in
 * server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts (Task 5
 * of the sub-project 4 plan), database calls routed through repositories.
 * `buildTrackedKeywordDtos` with `groupCuid` resolves every keyword's group
 * (manual pin OR rule match) and project-wide `firstTrackedDay` first, then
 * scopes all downstream SERP, coverage, competitor, volume, and location reads
 * to this group's units.
 */
export async function getTrackedKeywordGroupDetail(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<{ id: string; name: string; keywords: TrackedKeywordDto[] }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
    project.id,
    groupCuid,
  );
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");

  const built = await buildTrackedKeywordDtos(
    project.id,
    projectDomain(project.rootUrl ?? ""),
    {
      sinceDate: serpRankingRepo.recentRankingsLowerBound(),
      pick: () => pickLatestTwo,
      groupCuid: group.cuid,
    },
  );

  return {
    id: group.cuid,
    name: group.name,
    keywords: built.map((entry) => entry.dto),
  };
}
