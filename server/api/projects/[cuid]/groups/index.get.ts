import { listKeywordGroups } from "#server/services/groups/keyword-group-list";
import { resolveOwnedProject } from "#server/services/projects/ownership";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupListResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    return listKeywordGroups(project.id, filters);
  },
);
