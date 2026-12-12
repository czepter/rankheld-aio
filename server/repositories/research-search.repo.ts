import { and, desc, eq, notInArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { researchSearches } from "#server/db/schema.postgres";

export type ResearchSearchRow = typeof researchSearches.$inferSelect;

export type ResearchSearchWrite = {
  projectId: number;
  userId: string | null;
  kind: string;
  params: unknown;
  paramsHash: string;
  resultRows: number;
  costUsd: number;
};

/**
 * Records a search. The same search again (same project, kind and params hash)
 * updates its row: new params text, row count, `last_opened_at`, and adds its
 * cost to the row's (the row shows what the whole search has cost).
 * `created_at` stays the first run.
 */
export async function upsert(row: ResearchSearchWrite): Promise<ResearchSearchRow> {
  const [saved] = await db
    .insert(researchSearches)
    .values({
      projectId: row.projectId,
      userId: row.userId,
      kind: row.kind,
      params: row.params,
      paramsHash: row.paramsHash,
      resultRows: row.resultRows,
      costUsd: row.costUsd,
    })
    .onConflictDoUpdate({
      target: [
        researchSearches.projectId,
        researchSearches.kind,
        researchSearches.paramsHash,
      ],
      set: {
        userId: row.userId,
        params: row.params,
        resultRows: row.resultRows,
        // What the search cost in total: a retry that buys the seed that failed
        // adds its price, a repeat from the cache adds 0.
        costUsd: sql`${researchSearches.costUsd} + excluded.cost_usd`,
        lastOpenedAt: sql`now()`,
      },
    })
    .returning();
  return saved!;
}

/** The search of a project and kind with these params (by their hash), if kept. */
export async function findByParamsHash(
  projectId: number,
  kind: string,
  paramsHash: string,
): Promise<ResearchSearchRow | null> {
  const [row] = await db
    .select()
    .from(researchSearches)
    .where(
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.kind, kind),
        eq(researchSearches.paramsHash, paramsHash),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Deletes everything but the newest `keep` rows of one project and kind. */
export async function trimToNewest(
  projectId: number,
  kind: string,
  keep: number,
): Promise<number> {
  const newest = db
    .select({ id: researchSearches.id })
    .from(researchSearches)
    .where(
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.kind, kind),
      ),
    )
    .orderBy(desc(researchSearches.lastOpenedAt), desc(researchSearches.id))
    .limit(keep);
  const deleted = await db
    .delete(researchSearches)
    .where(
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.kind, kind),
        notInArray(researchSearches.id, newest),
      ),
    )
    .returning({ id: researchSearches.id });
  return deleted.length;
}

export async function listNewest(
  projectId: number,
  kind: string,
  limit: number,
): Promise<ResearchSearchRow[]> {
  return db
    .select()
    .from(researchSearches)
    .where(
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.kind, kind),
      ),
    )
    .orderBy(desc(researchSearches.lastOpenedAt), desc(researchSearches.id))
    .limit(limit);
}

/** One search of this project; another project's cuid finds nothing. */
export async function findByCuid(
  projectId: number,
  cuid: string,
): Promise<ResearchSearchRow | null> {
  const [row] = await db
    .select()
    .from(researchSearches)
    .where(
      and(eq(researchSearches.projectId, projectId), eq(researchSearches.cuid, cuid)),
    )
    .limit(1);
  return row ?? null;
}

export async function touch(id: number): Promise<void> {
  await db
    .update(researchSearches)
    .set({ lastOpenedAt: sql`now()` })
    .where(eq(researchSearches.id, id));
}
