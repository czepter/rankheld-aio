import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
} from "#server/db/schema.postgres";

export type TrackedKeywordGroupRow = typeof trackedKeywordGroups.$inferSelect;
export type NewTrackedKeywordGroupRow =
  typeof trackedKeywordGroups.$inferInsert;
export type TrackedKeywordGroupRuleRow =
  typeof trackedKeywordGroupRules.$inferSelect;
export type NewTrackedKeywordGroupRuleRow =
  typeof trackedKeywordGroupRules.$inferInsert;

/**
 * Every tracked-keyword group for a project, ordered `(createdAt, id)` —
 * matches `loadTrackedKeywordGroupsWithRules`'s tie-break so groups with an
 * identical `createdAt` (e.g. seeded together) still sort deterministically.
 */
export async function listByProject(
  projectId: number,
): Promise<TrackedKeywordGroupRow[]> {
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
      and(
        eq(trackedKeywordGroups.cuid, cuid),
        eq(trackedKeywordGroups.projectId, projectId),
      ),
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

/** Deletes a group by id. `tracked_keyword_group_rules` cascade via FK; linked `tracked_keywords.groupId` set-null via FK. */
export async function deleteById(id: number): Promise<void> {
  await db.delete(trackedKeywordGroups).where(eq(trackedKeywordGroups.id, id));
}

// ---- transactional group+rule writes ------------------------------------

/**
 * FIXED (spec 6.3 finding 7) — same finding and same shape as
 * server/repositories/keyword-group.repo.ts, whose docstring carries the full
 * reasoning. Short version: the update path is UPDATE name, DELETE every rule,
 * INSERT the new set, and a failure between the DELETE and the INSERT strips
 * an existing, working group of its rules. Both pairs are one transaction now,
 * and the granular statements are no longer exported.
 */
export type GroupWriteTransaction = Pick<
  typeof db,
  "insert" | "update" | "delete"
>;

export type GroupWriteDatabase = {
  transaction<T>(
    callback: (tx: GroupWriteTransaction) => Promise<T>,
  ): Promise<T>;
};

/** Rule payload without `groupId` — the caller cannot know it before the group row exists. */
export type TrackedKeywordGroupRuleValues = Omit<
  NewTrackedKeywordGroupRuleRow,
  "groupId"
>;

async function insertRules(
  tx: GroupWriteTransaction,
  groupId: number,
  rules: ReadonlyArray<TrackedKeywordGroupRuleValues>,
): Promise<void> {
  if (rules.length === 0) return;
  await tx
    .insert(trackedKeywordGroupRules)
    .values(rules.map((rule) => ({ ...rule, groupId })))
    .onConflictDoNothing()
    .execute();
}

/** Inserts the group and its rules atomically. Throws the raw `DrizzleQueryError` on a duplicate `(projectId, name)`; `isUniqueViolation` (#server/services/errors) is what reads it. */
export async function insertGroupWithRules(
  values: NewTrackedKeywordGroupRow,
  rules: ReadonlyArray<TrackedKeywordGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<{ id: number; cuid: string; name: string }> {
  return database.transaction(async (tx) => {
    const rows = await tx
      .insert(trackedKeywordGroups)
      .values(values)
      .returning({
        id: trackedKeywordGroups.id,
        cuid: trackedKeywordGroups.cuid,
        name: trackedKeywordGroups.name,
      })
      .execute();
    const group = rows[0]!;

    await insertRules(tx, group.id, rules);

    return group;
  });
}

/** Renames the group and replaces its rule set wholesale, atomically. A duplicate-name clash rolls the rule replacement back with it. */
export async function renameGroupAndReplaceRules(
  id: number,
  name: string,
  rules: ReadonlyArray<TrackedKeywordGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx
      .update(trackedKeywordGroups)
      .set({ name })
      .where(eq(trackedKeywordGroups.id, id))
      .execute();
    await tx
      .delete(trackedKeywordGroupRules)
      .where(eq(trackedKeywordGroupRules.groupId, id))
      .execute();
    await insertRules(tx, id, rules);
  });
}
