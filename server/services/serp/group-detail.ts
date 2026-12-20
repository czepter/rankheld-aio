import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "./constants";
import { listTrackedKeywordDtos } from "./list";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

/**
 * Relocated from the previously-inline logic in
 * server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts (Task 5
 * of the sub-project 4 plan), database calls routed through repositories.
 * `listTrackedKeywordDtos` already resolves each keyword's group (manual pin
 * OR rule match) via `resolveTrackedKeywordGroup`, so membership here is just
 * a filter on the resolved `groupId` — no need to duplicate the resolution.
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

  const dtos = await listTrackedKeywordDtos(
    project.id,
    projectDomain(project.rootUrl ?? ""),
  );

  return {
    id: group.cuid,
    name: group.name,
    keywords: dtos.filter((d) => d.groupId === group.cuid),
  };
}
