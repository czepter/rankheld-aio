import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  providerResponseCache,
  researchSearchAnswers,
  researchSearches,
} from "#server/db/schema.postgres";

/**
 * Links the stored answers of these cache keys to a search. Only answers and
 * searches of this project are linked: an unknown key, another project's
 * search and an account-level answer link nothing. A link that exists is
 * renewed, not doubled.
 */
export async function link(
  projectId: number,
  searchId: number,
  cacheKeys: string[],
): Promise<void> {
  if (cacheKeys.length === 0) return;
  const [search] = await db
    .select({ id: researchSearches.id })
    .from(researchSearches)
    .where(
      and(
        eq(researchSearches.id, searchId),
        eq(researchSearches.projectId, projectId),
      ),
    )
    .limit(1);
  if (!search) return;
  const answers = await db
    .select({ id: providerResponseCache.id })
    .from(providerResponseCache)
    .where(
      and(
        eq(providerResponseCache.projectId, projectId),
        inArray(providerResponseCache.cacheKey, cacheKeys),
      ),
    );
  if (answers.length === 0) return;
  await db
    .insert(researchSearchAnswers)
    .values(answers.map((answer) => ({ searchId, cacheId: answer.id })))
    .onConflictDoUpdate({
      target: [researchSearchAnswers.searchId, researchSearchAnswers.cacheId],
      set: { linkedAt: sql`now()` },
    });
}

/** Drops all but the `keep` most recently written links of one search. */
export async function trimToNewest(
  searchId: number,
  keep: number,
): Promise<void> {
  const newest = db
    .select({ id: researchSearchAnswers.id })
    .from(researchSearchAnswers)
    .where(eq(researchSearchAnswers.searchId, searchId))
    .orderBy(
      desc(researchSearchAnswers.linkedAt),
      desc(researchSearchAnswers.id),
    )
    .limit(keep);
  await db
    .delete(researchSearchAnswers)
    .where(
      and(
        eq(researchSearchAnswers.searchId, searchId),
        notInArray(researchSearchAnswers.id, newest),
      ),
    );
}

/** Of these searches, the ids of those that keep at least one stored answer. */
export async function searchIdsWithAnswers(
  searchIds: number[],
): Promise<Set<number>> {
  if (searchIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ searchId: researchSearchAnswers.searchId })
    .from(researchSearchAnswers)
    .where(inArray(researchSearchAnswers.searchId, searchIds));
  return new Set(rows.map((row) => row.searchId));
}
