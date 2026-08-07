import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { avgPosition } from "~~/shared/utils/serp-position";
import { listTrackedKeywordDtos } from "./list";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./group-resolve";

/**
 * Relocated from server/utils/tracked-keyword-groups.ts's
 * `listTrackedKeywordGroupDtos` (Task 5 of the sub-project 4 plan), database
 * calls routed through repositories. See ./group-resolve.ts's docstring for
 * why the resolve logic lives in its own file rather than here.
 */

export type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  /** subset of keywordCount actually ranking — pairs with avgPosition for a coverage caption. */
  rankedCount: number;
  change: number | null;
  /** the group's matching rules; empty for a hand-curated group. `normalizedTerm` is deliberately not exposed — it's a matching detail, not display copy. */
  rules: { mode: string; term: string }[];
};

export async function listTrackedKeywordGroupDtos(
  projectId: number,
  domain: string,
): Promise<TrackedKeywordGroupDto[]> {
  const [groups, trackedRows] = await Promise.all([
    loadTrackedKeywordGroupsWithRules(projectId),
    trackedKeywordRepo.listByProject(projectId),
  ]);

  if (groups.length === 0) return [];

  const dtos = await listTrackedKeywordDtos(projectId, domain);
  const positionByCuid = new Map(dtos.map((d) => [d.id, d.position]));
  const changeByCuid = new Map(dtos.map((d) => [d.id, d.change]));

  return groups.map((group) => {
    const members = trackedRows.filter(
      (row) =>
        resolveTrackedKeywordGroup(row.normalizedKeyword, row.groupId, groups)
          ?.id === group.id,
    );
    const position = avgPosition(
      members.map((m) => positionByCuid.get(m.cuid) ?? null),
    );
    const changes = members
      .map((m) => changeByCuid.get(m.cuid))
      .filter((c): c is number => typeof c === "number");
    const change =
      changes.length > 0
        ? Math.round(
            (changes.reduce((sum, c) => sum + c, 0) / changes.length) * 10,
          ) / 10
        : null;
    return {
      id: group.cuid,
      name: group.name,
      keywordCount: members.length,
      avgPosition: position.value,
      rankedCount: position.rankedCount,
      change,
      rules: group.rules.map((r) => ({ mode: r.mode, term: r.term })),
    };
  });
}
