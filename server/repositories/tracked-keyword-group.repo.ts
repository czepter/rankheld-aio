import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywordGroupRules, trackedKeywordGroups } from "#server/db/schema.postgres";

export type TrackedKeywordGroupRow = typeof trackedKeywordGroups.$inferSelect;
export type NewTrackedKeywordGroupRow = typeof trackedKeywordGroups.$inferInsert;
export type TrackedKeywordGroupRuleRow = typeof trackedKeywordGroupRules.$inferSelect;
export type NewTrackedKeywordGroupRuleRow = typeof trackedKeywordGroupRules.$inferInsert;

/**
 * Every tracked-keyword group for a project, ordered `(createdAt, id)` —
 * matches `loadTrackedKeywordGroupsWithRules`'s tie-break so groups with an
 * identical `createdAt` (e.g. seeded together) still sort deterministically.
 */
export async function listByProject(projectId: number): Promise<TrackedKeywordGroupRow[]> {
  return db
    .select()
    .from(trackedKeywordGroups)
    .where(eq(trackedKeywordGroups.projectId, projectId))
    .orderBy(trackedKeywordGroups.createdAt, trackedKeywordGroups.id);
}

/** A single group by cuid, scoped to the project. Consumed by every tracked-keyword-groups endpoint. */
export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<TrackedKeywordGroupRow | undefined> {
  const rows = await db
    .select()
    .from(trackedKeywordGroups)
    .where(
      and(eq(trackedKeywordGroups.cuid, cuid), eq(trackedKeywordGroups.projectId, projectId)),
    )
    .limit(1);

  return rows[0];
}

/** Rules for a fixed set of groups. Consumed by `loadTrackedKeywordGroupsWithRules`. Returns `[]` without querying when `groupIds` is empty. */
export async function listRulesByGroupIds(
  groupIds: number[],
): Promise<TrackedKeywordGroupRuleRow[]> {
  if (groupIds.length === 0) return [];
  return db
    .select()
    .from(trackedKeywordGroupRules)
    .where(inArray(trackedKeywordGroupRules.groupId, groupIds));
}

/** Inserts one group. Throws the raw `DrizzleQueryError` on a duplicate `(projectId, name)` — see the frozen 409-dead-code finding from Task 2. */
export async function insert(
  values: NewTrackedKeywordGroupRow,
): Promise<{ id: number; cuid: string; name: string }> {
  const rows = await db
    .insert(trackedKeywordGroups)
    .values(values)
    .returning({
      id: trackedKeywordGroups.id,
      cuid: trackedKeywordGroups.cuid,
      name: trackedKeywordGroups.name,
    });

  return rows[0]!;
}

/** Renames a group by id. Same duplicate-name behavior as `insert`. */
export async function updateName(id: number, name: string): Promise<void> {
  await db.update(trackedKeywordGroups).set({ name }).where(eq(trackedKeywordGroups.id, id));
}

/** Deletes a group by id. `tracked_keyword_group_rules` cascade via FK; linked `tracked_keywords.groupId` set-null via FK. */
export async function deleteById(id: number): Promise<void> {
  await db.delete(trackedKeywordGroups).where(eq(trackedKeywordGroups.id, id));
}

/** Wholesale rule replace step 1: deletes every rule for a group. */
export async function deleteRulesByGroupId(groupId: number): Promise<void> {
  await db.delete(trackedKeywordGroupRules).where(eq(trackedKeywordGroupRules.groupId, groupId));
}

/** Wholesale rule replace step 2 (and initial group creation): inserts rules, ignoring duplicate `(groupId, mode, normalizedTerm)` rows. No-ops on an empty `rules` array without querying. */
export async function insertRulesIgnoringDuplicates(
  rules: NewTrackedKeywordGroupRuleRow[],
): Promise<void> {
  if (rules.length === 0) return;
  await db.insert(trackedKeywordGroupRules).values(rules).onConflictDoNothing();
}
