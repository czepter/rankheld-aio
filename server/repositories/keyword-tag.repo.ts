import { and, asc, count, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { keywordTags, savedKeywordTags } from "#server/db/schema.postgres";

export type KeywordTagRow = typeof keywordTags.$inferSelect;

export async function listByProject(projectId: number): Promise<KeywordTagRow[]> {
  return db
    .select()
    .from(keywordTags)
    .where(eq(keywordTags.projectId, projectId))
    .orderBy(asc(keywordTags.normalizedName));
}

export async function countByProject(projectId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(keywordTags)
    .where(eq(keywordTags.projectId, projectId));
  return row?.n ?? 0;
}

export async function findById(
  projectId: number,
  id: number,
): Promise<KeywordTagRow | null> {
  const [row] = await db
    .select()
    .from(keywordTags)
    .where(and(eq(keywordTags.projectId, projectId), eq(keywordTags.id, id)))
    .limit(1);
  return row ?? null;
}

/** The project's tags among these ids. Ids of another project match nothing. */
export async function findByIds(
  projectId: number,
  ids: number[],
): Promise<KeywordTagRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(keywordTags)
    .where(and(eq(keywordTags.projectId, projectId), inArray(keywordTags.id, ids)));
}

export async function findByNormalizedNames(
  projectId: number,
  normalizedNames: string[],
): Promise<KeywordTagRow[]> {
  if (normalizedNames.length === 0) return [];
  return db
    .select()
    .from(keywordTags)
    .where(
      and(
        eq(keywordTags.projectId, projectId),
        inArray(keywordTags.normalizedName, normalizedNames),
      ),
    );
}

export type KeywordTagInsert = {
  projectId: number;
  name: string;
  normalizedName: string;
  color: number;
};

/**
 * Inserts tags; a name that exists already (ignoring case) is left alone, so
 * two requests creating the same tag at once end with one row. Returns the rows
 * that were created.
 */
export async function insertMany(rows: KeywordTagInsert[]): Promise<KeywordTagRow[]> {
  if (rows.length === 0) return [];
  return db.insert(keywordTags).values(rows).onConflictDoNothing().returning();
}

export async function update(
  projectId: number,
  id: number,
  patch: { name?: string; normalizedName?: string; color?: number },
): Promise<KeywordTagRow | null> {
  const [row] = await db
    .update(keywordTags)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(keywordTags.projectId, projectId), eq(keywordTags.id, id)))
    .returning();
  return row ?? null;
}

export async function remove(projectId: number, id: number): Promise<boolean> {
  const rows = await db
    .delete(keywordTags)
    .where(and(eq(keywordTags.projectId, projectId), eq(keywordTags.id, id)))
    .returning({ id: keywordTags.id });
  return rows.length > 0;
}

/** How many saved keywords carry each of the project's tags. */
export async function savedUsageByTag(
  projectId: number,
): Promise<Map<number, number>> {
  const rows = await db
    .select({ tagId: savedKeywordTags.tagId, n: count() })
    .from(savedKeywordTags)
    .innerJoin(keywordTags, eq(keywordTags.id, savedKeywordTags.tagId))
    .where(eq(keywordTags.projectId, projectId))
    .groupBy(savedKeywordTags.tagId);
  return new Map(rows.map((row) => [row.tagId, row.n]));
}

/**
 * How many tracked keywords carry each tag. RANKH-47 adds
 * `tracked_keyword_tags`; until that table exists nothing is tracked-tagged and
 * this is empty. The tag service sums it with the saved usage, so the confirm
 * text and the 409 count already name both once the join table lands: this is
 * the one place to change.
 */
export async function trackedUsageByTag(
  _projectId: number,
): Promise<Map<number, number>> {
  return new Map();
}
