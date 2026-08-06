import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import {
  queryMatchesRuleNodes,
  toKeywordGroupRuleNodes,
} from "~~/shared/utils/keyword-group-match";

/**
 * Group loading + resolution, relocated from
 * server/utils/tracked-keyword-group-resolve.ts (Task 5 of the sub-project 4
 * plan), database calls routed through repositories.
 *
 * Kept in its own file, separate from ./list.ts and ./groups.ts, for the same
 * reason the original module split it out: ./list.ts's
 * `listTrackedKeywordDtos` needs this resolve logic to populate
 * `TrackedKeywordDto.groupId`/`groupIsManual`, and ./groups.ts's
 * `listTrackedKeywordGroupDtos` needs both this file AND `listTrackedKeywordDtos`
 * — so this file must not import from ./list.ts, or the two would cycle.
 */

export type TrackedKeywordGroupRuleRow = {
  mode: string;
  term: string;
  normalizedTerm: string;
};

export type TrackedKeywordGroupWithRules = {
  id: number;
  cuid: string;
  name: string;
  createdAt: Date;
  rules: TrackedKeywordGroupRuleRow[];
};

export async function loadTrackedKeywordGroupsWithRules(
  projectId: number,
): Promise<TrackedKeywordGroupWithRules[]> {
  const groups = await trackedKeywordGroupRepo.listByProject(projectId);
  if (groups.length === 0) return [];

  const groupIds = groups.map((g) => g.id);
  const allRules = await trackedKeywordGroupRepo.listRulesByGroupIds(groupIds);

  const rulesByGroup = new Map<number, TrackedKeywordGroupRuleRow[]>();
  for (const row of allRules) {
    const list = rulesByGroup.get(row.groupId) ?? [];
    list.push({
      mode: row.mode,
      term: row.term,
      normalizedTerm: row.normalizedTerm,
    });
    rulesByGroup.set(row.groupId, list);
  }

  return groups.map((g) => ({
    id: g.id,
    cuid: g.cuid,
    name: g.name,
    createdAt: g.createdAt,
    rules: rulesByGroup.get(g.id) ?? [],
  }));
}

export function resolveTrackedKeywordGroup(
  normalizedKeyword: string,
  manualGroupId: number | null,
  groups: readonly TrackedKeywordGroupWithRules[],
): TrackedKeywordGroupWithRules | null {
  if (manualGroupId !== null) {
    return groups.find((g) => g.id === manualGroupId) ?? null;
  }

  for (const group of groups) {
    const nodes = toKeywordGroupRuleNodes(group.rules);
    if (queryMatchesRuleNodes(normalizedKeyword, nodes)) return group;
  }

  return null;
}
