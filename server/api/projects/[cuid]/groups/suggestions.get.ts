import {
  fetchProjectQuerySuggestionInputs,
  loadKeywordGroupsWithRules,
  loadProjectPropertyIds,
  toMatcherRules,
} from "#server/services/groups/keyword-group-shared";
import { requireProjectAccessForEvent } from "#server/utils/project-access-event";
import { buildKeywordGroupSuggestions } from "~~/shared/utils/keyword-group-suggestions";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupSuggestionsResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupSuggestionsResponse> => {
    const { project } = await requireProjectAccessForEvent(
      event,
      "project.read",
    );
    const filters = getProjectPerformanceRequestFilters(event);

    const [groups, propertyIds] = await Promise.all([
      loadKeywordGroupsWithRules(project.id),
      loadProjectPropertyIds(project.id),
    ]);
    if (propertyIds.length === 0) return { suggestions: [] };

    // Hide terms already covered by an existing group's rules.
    const existingRules = groups.flatMap((group) =>
      toMatcherRules(group.rules),
    );
    const inputs = await fetchProjectQuerySuggestionInputs({
      propertyIds,
      filters,
    });
    const suggestions = buildKeywordGroupSuggestions({
      queries: inputs,
      existingRules,
    });

    return { suggestions };
  },
);
