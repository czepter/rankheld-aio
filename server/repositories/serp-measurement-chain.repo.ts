import { and, asc, eq, inArray, lte } from "drizzle-orm";

import { db } from "#server/db";
import { serpMeasurementChains } from "#server/db/schema.postgres";
import * as serpMeasurementQueryRepo from "#server/repositories/serp-measurement-query.repo";

export type SerpMeasurementChainRow = typeof serpMeasurementChains.$inferSelect;

type Executor = Omit<typeof db, "$client">;

/**
 * Creates the chain of a unit and day together with its first query. Of several
 * concurrent callers exactly one gets the ids back and may send; the others get
 * null. The transaction opens here because services may not import `#server/db`.
 */
export async function claimChain(input: {
  serpKeywordId: number;
  date: string;
  startedAt: Date;
  deadlineAt: Date;
  nextCheckAt: Date;
  depthRequested: number;
}): Promise<{ chainId: number; queryId: number } | null> {
  const { depthRequested, ...chain } = input;
  return db.transaction(async (tx) => {
    const rows = await tx
      .insert(serpMeasurementChains)
      .values({ ...chain, state: "collecting" })
      .onConflictDoNothing({
        target: [
          serpMeasurementChains.serpKeywordId,
          serpMeasurementChains.date,
        ],
      })
      .returning({ id: serpMeasurementChains.id });
    const chainId = rows[0]?.id;
    if (chainId === undefined) return null;

    const queryId = await serpMeasurementQueryRepo.insertQuery(
      { chainId, seq: 1, dispatchedAt: input.startedAt, depthRequested },
      tx,
    );
    return { chainId, queryId };
  });
}

/**
 * Runs `fn` in one transaction holding the row lock of the chain, so postback
 * and tick transitions happen one after the other. Resolves to null when the
 * chain no longer exists or, with `skipLocked`, when another tick holds it.
 */
export async function withLockedChain<T>(
  chainId: number,
  fn: (locked: { chain: SerpMeasurementChainRow; tx: Executor }) => Promise<T>,
  options: { skipLocked?: boolean } = {},
): Promise<T | null> {
  return db.transaction(async (tx) => {
    const select = tx
      .select()
      .from(serpMeasurementChains)
      .where(eq(serpMeasurementChains.id, chainId))
      .limit(1);
    const rows = await (options.skipLocked
      ? select.for("update", { skipLocked: true })
      : select.for("update"));
    const chain = rows[0];
    if (!chain) return null;
    return fn({ chain, tx });
  });
}

/** The chains still collecting whose next check is due by `dueBy`, oldest first. */
export async function listDueChains(
  dueBy: Date,
  limit: number,
): Promise<{ id: number; serpKeywordId: number }[]> {
  return db
    .select({
      id: serpMeasurementChains.id,
      serpKeywordId: serpMeasurementChains.serpKeywordId,
    })
    .from(serpMeasurementChains)
    .where(
      and(
        eq(serpMeasurementChains.state, "collecting"),
        lte(serpMeasurementChains.nextCheckAt, dueBy),
      ),
    )
    .orderBy(asc(serpMeasurementChains.nextCheckAt))
    .limit(limit);
}

/** The unit of a chain, or null when the chain no longer exists. */
export async function findUnitId(chainId: number): Promise<number | null> {
  const rows = await db
    .select({ serpKeywordId: serpMeasurementChains.serpKeywordId })
    .from(serpMeasurementChains)
    .where(eq(serpMeasurementChains.id, chainId))
    .limit(1);
  return rows[0]?.serpKeywordId ?? null;
}

/** Units among `serpKeywordIds` that already have a chain on `date`. */
export async function listUnitIdsWithChainOn(
  serpKeywordIds: number[],
  date: string,
): Promise<{ serpKeywordId: number }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({ serpKeywordId: serpMeasurementChains.serpKeywordId })
    .from(serpMeasurementChains)
    .where(
      and(
        inArray(serpMeasurementChains.serpKeywordId, serpKeywordIds),
        eq(serpMeasurementChains.date, date),
      ),
    );
}

export async function setNextCheckAt(
  chainId: number,
  nextCheckAt: Date,
  executor: Executor,
): Promise<void> {
  await executor
    .update(serpMeasurementChains)
    .set({ nextCheckAt })
    .where(eq(serpMeasurementChains.id, chainId));
}

export async function markFinalized(
  chainId: number,
  result: {
    outcome: string;
    stopReason: string | null;
    finalSeq: number | null;
    finalizedAt: Date;
  },
  executor: Executor,
): Promise<void> {
  await executor
    .update(serpMeasurementChains)
    .set({ ...result, state: "finalized" })
    .where(eq(serpMeasurementChains.id, chainId));
}
