import { listKeywordGroups } from "#server/services/groups/keyword-group-list";
import { requireProjectAccessForEvent } from "#server/utils/project-access-event";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupListResponse> => {
    const { project } = await requireProjectAccessForEvent(
      event,
      "project.read",
    );
    const filters = getProjectPerformanceRequestFilters(event);
    return listKeywordGroups(project.id, filters);
  },
);
