import { and, desc, eq, notInArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { researchSearches } from "#server/db/schema.postgres";

export type ResearchSearchRow = typeof researchSearches.$inferSelect;

export type ResearchSearchWrite = {
  projectId: number;
  userId: string | null;
  kind: string;
  params: unknown;
  /** On a repeat, leave the stored params as they are. */
  keepParams?: boolean;
  paramsHash: string;
  /** What the history list shows. */
  label: string;
  /** Left out: a new row has 0, an existing row keeps its count (a failed run found none). */
  resultRows?: number;
  costUsd: number;
};

/**
 * Records a search. The same search again (same project, kind and params hash)
 * updates its row: new params, label, row count and `last_run_at`, and adds
 * the cost of this run to the cost of the row.
 * `created_at` stays the first run.
 */
export async function upsert(
  row: ResearchSearchWrite,
): Promise<ResearchSearchRow> {
  const [saved] = await db
    .insert(researchSearches)
    .values({
      projectId: row.projectId,
      userId: row.userId,
      kind: row.kind,
      params: row.params,
      paramsHash: row.paramsHash,
      label: row.label,
      resultRows: row.resultRows ?? 0,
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
        params: row.keepParams ? researchSearches.params : row.params,
        label: row.label,
        ...(row.resultRows === undefined ? {} : { resultRows: row.resultRows }),
        // What a search cost is what every run of it cost: a repeat from the
        // cache adds 0, a retry or a search after the cache ran out adds what
        // it paid.
        costUsd: sql`${researchSearches.costUsd} + excluded.cost_usd`,
        lastRunAt: sql`now()`,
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
    .orderBy(desc(researchSearches.lastRunAt), desc(researchSearches.id))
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
    .orderBy(desc(researchSearches.lastRunAt), desc(researchSearches.id))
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
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.cuid, cuid),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The search of this project, kind and identity, if there is one. */
export async function findByHash(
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

export async function touch(id: number): Promise<void> {
  await db
    .update(researchSearches)
    .set({ lastRunAt: sql`now()` })
    .where(eq(researchSearches.id, id));
}

/** Removes one search of this project; true when a row went. */
export async function removeByCuid(
  projectId: number,
  cuid: string,
): Promise<boolean> {
  const removed = await db
    .delete(researchSearches)
    .where(
      and(
        eq(researchSearches.projectId, projectId),
        eq(researchSearches.cuid, cuid),
      ),
    )
    .returning({ id: researchSearches.id });
  return removed.length > 0;
}
