import { eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { queryMatchesRuleNodes, toKeywordGroupRuleNodes } from "~~/shared/utils/keyword-group-match";
import { listTrackedKeywordDtos } from "./serp-keywords";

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

export async function listTrackedKeywordGroupDtos(
  projectId: number,
  domain: string,
): Promise<{ id: string; name: string; keywordCount: number; avgPosition: number | null }[]> {
  const [groups, trackedRows] = await Promise.all([
    loadTrackedKeywordGroupsWithRules(projectId),
    db
      .select({
        cuid: trackedKeywords.cuid,
        normalizedKeyword: trackedKeywords.normalizedKeyword,
        groupId: trackedKeywords.groupId,
      })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.projectId, projectId)),
  ]);

  if (groups.length === 0) return [];

  const dtos = await listTrackedKeywordDtos(projectId, domain);
  const positionByCuid = new Map(dtos.map((d) => [d.id, d.position]));

  return groups.map((group) => {
    const members = trackedRows.filter(
      (row) =>
        resolveTrackedKeywordGroup(row.normalizedKeyword, row.groupId, groups)?.id === group.id,
    );
    const positions = members
      .map((m) => positionByCuid.get(m.cuid))
      .filter((p): p is number => typeof p === "number");
    const avgPosition =
      positions.length > 0
        ? Math.round((positions.reduce((sum, p) => sum + p, 0) / positions.length) * 10) / 10
        : null;
    return { id: group.cuid, name: group.name, keywordCount: members.length, avgPosition };
  });
}
