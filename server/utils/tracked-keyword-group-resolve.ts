import { eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
} from "#server/db/schema.postgres";
import { queryMatchesRuleNodes, toKeywordGroupRuleNodes } from "~~/shared/utils/keyword-group-match";

/**
 * Group loading + resolution, extracted from tracked-keyword-groups.ts so it
 * has no dependency on serp-keywords.ts. serp-keywords.ts needs this logic to
 * populate TrackedKeywordDto.groupId/groupIsManual, and
 * tracked-keyword-groups.ts (which imports listTrackedKeywordDtos from
 * serp-keywords.ts) re-exports these for its existing consumers — keeping the
 * two DB-calling functions here breaks that would-be import cycle.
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
  const groups = await db
    .select({
      id: trackedKeywordGroups.id,
      cuid: trackedKeywordGroups.cuid,
      name: trackedKeywordGroups.name,
      createdAt: trackedKeywordGroups.createdAt,
    })
    .from(trackedKeywordGroups)
    .where(eq(trackedKeywordGroups.projectId, projectId))
    .orderBy(trackedKeywordGroups.createdAt, trackedKeywordGroups.id);

  if (groups.length === 0) return [];

  const groupIds = groups.map((g) => g.id);
  const allRules = await db
    .select({
      groupId: trackedKeywordGroupRules.groupId,
      mode: trackedKeywordGroupRules.mode,
      term: trackedKeywordGroupRules.term,
      normalizedTerm: trackedKeywordGroupRules.normalizedTerm,
    })
    .from(trackedKeywordGroupRules)
    .where(inArray(trackedKeywordGroupRules.groupId, groupIds));

  const rulesByGroup = new Map<number, TrackedKeywordGroupRuleRow[]>();
  for (const row of allRules) {
    const list = rulesByGroup.get(row.groupId) ?? [];
    list.push({ mode: row.mode, term: row.term, normalizedTerm: row.normalizedTerm });
    rulesByGroup.set(row.groupId, list);
  }

  return groups.map((g) => ({ ...g, rules: rulesByGroup.get(g.id) ?? [] }));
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
