import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import { listTrackedKeywordDtos } from "./serp-keywords";
// The actual group loading/resolution logic lives in tracked-keyword-group-resolve.ts
// so serp-keywords.ts can depend on it too without creating an import cycle
// (this file already imports listTrackedKeywordDtos from serp-keywords.ts). Import
// (don't re-export) here — re-exporting caused duplicate-auto-import warnings
// since Nuxt auto-imports named exports of both server/utils files globally.
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./tracked-keyword-group-resolve";

export async function listTrackedKeywordGroupDtos(
  projectId: number,
  domain: string,
): Promise<
  {
    id: string;
    name: string;
    keywordCount: number;
    avgPosition: number | null;
    change: number | null;
  }[]
> {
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
  const changeByCuid = new Map(dtos.map((d) => [d.id, d.change]));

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
    const changes = members
      .map((m) => changeByCuid.get(m.cuid))
      .filter((c): c is number => typeof c === "number");
    const change =
      changes.length > 0
        ? Math.round((changes.reduce((sum, c) => sum + c, 0) / changes.length) * 10) / 10
        : null;
    return {
      id: group.cuid,
      name: group.name,
      keywordCount: members.length,
      avgPosition,
      change,
    };
  });
}
