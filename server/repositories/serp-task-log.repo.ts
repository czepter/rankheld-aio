import { and, asc, eq, gt, gte, inArray, isNull, lt, lte } from "drizzle-orm";

import { db } from "#server/db";
import { serpTaskLog } from "#server/db/schema.postgres";

export type SerpTaskLogRow = typeof serpTaskLog.$inferSelect;
export type NewSerpTaskLogRow = typeof serpTaskLog.$inferInsert;

/**
 * Technical units with an open (unretrieved, non-abandoned) `serp_task_log`
 * row among a candidate id set. Consumed by the enqueue in-flight dedup —
 * presence of an open row for a unit means it is already posted and should
 * not be posted again.
 */
export async function findOpenSerpKeywordIds(
  serpKeywordIds: number[],
): Promise<{ serpKeywordId: number }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({ serpKeywordId: serpTaskLog.serpKeywordId })
    .from(serpTaskLog)
    .where(
      and(
        inArray(serpTaskLog.serpKeywordId, serpKeywordIds),
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
      ),
    );
}

/**
 * Insert-or-ignore a batch of freshly posted task rows. A retried BullMQ job
 * could re-post the same provider task; the unique index on
 * `provider_task_id` would otherwise throw and abort the whole job, so
 * conflicts are swallowed here rather than surfaced.
 */
export async function insertLogRowsIgnoringDuplicates(
  rows: { serpKeywordId: number; providerTaskId: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(serpTaskLog).values(rows).onConflictDoNothing();
}

/**
 * Marks the row for a delivered provider task id retrieved. Unconditional —
 * matches the original inline query verbatim, no `isNull` guard on
 * `retrievedAt`/`abandonedAt` (a no-op if no row matches the task id).
 */
export async function markRetrieved(
  providerTaskId: string,
  executor: Omit<typeof db, "$client"> = db,
): Promise<void> {
  await executor
    .update(serpTaskLog)
    .set({ retrievedAt: new Date() })
    .where(eq(serpTaskLog.providerTaskId, providerTaskId));
}

/**
 * Open rows whose `enqueued_at` falls strictly between the give-up cutoff
 * and the stale cutoff — old enough to retry directly (sweep 2), not yet
 * old enough to give up on (sweep 3). Bounds are exact: the lower bound is
 * a strict `>` so a row exactly at the give-up threshold falls through to
 * `findAbandonable`'s `<=` instead of being retried here.
 */
export async function findStaleOpenRows(
  staleCutoff: Date,
  giveUpCutoff: Date,
): Promise<{ providerTaskId: string }[]> {
  return db
    .select({ providerTaskId: serpTaskLog.providerTaskId })
    .from(serpTaskLog)
    .where(
      and(
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
        lt(serpTaskLog.enqueuedAt, staleCutoff),
        gt(serpTaskLog.enqueuedAt, giveUpCutoff),
      ),
    );
}

/**
 * Marks every still-open row at or past the give-up cutoff abandoned, and
 * returns the rows it touched. Lower bound is an inclusive `<=` — a row
 * exactly at the give-up threshold is caught here (not by
 * `findStaleOpenRows`'s strict `>` lower bound).
 */
export async function abandonPastGiveUp(
  giveUpCutoff: Date,
): Promise<
  { providerTaskId: string; serpKeywordId: number; enqueuedAt: Date }[]
> {
  return db
    .update(serpTaskLog)
    .set({ abandonedAt: new Date() })
    .where(
      and(
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
        lte(serpTaskLog.enqueuedAt, giveUpCutoff),
      ),
    )
    .returning({
      providerTaskId: serpTaskLog.providerTaskId,
      serpKeywordId: serpTaskLog.serpKeywordId,
      enqueuedAt: serpTaskLog.enqueuedAt,
    });
}

/**
 * Closes the still-open rows of a finished chain, so a query that never
 * delivers does not block the unit's next enqueue for the 3-day give-up window.
 * A row already retrieved or abandoned is left alone.
 */
export async function abandonOpenByProviderTaskIds(
  providerTaskIds: string[],
  abandonedAt: Date,
  executor: Omit<typeof db, "$client"> = db,
): Promise<void> {
  if (providerTaskIds.length === 0) return;
  await executor
    .update(serpTaskLog)
    .set({ abandonedAt })
    .where(
      and(
        inArray(serpTaskLog.providerTaskId, providerTaskIds),
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
      ),
    );
}

/**
 * Whether Rankheld ever posted this provider task. Retrieved and abandoned
 * rows count: they still prove the task was posted from here.
 */
export async function existsByProviderTaskId(
  providerTaskId: string,
): Promise<boolean> {
  const rows = await db
    .select({ providerTaskId: serpTaskLog.providerTaskId })
    .from(serpTaskLog)
    .where(eq(serpTaskLog.providerTaskId, providerTaskId))
    .limit(1);
  return rows.length > 0;
}

/** The batch form of `existsByProviderTaskId`: the ids that have a row. */
export async function listExistingProviderTaskIds(
  providerTaskIds: string[],
): Promise<Set<string>> {
  if (providerTaskIds.length === 0) return new Set();
  const rows = await db
    .select({ providerTaskId: serpTaskLog.providerTaskId })
    .from(serpTaskLog)
    .where(inArray(serpTaskLog.providerTaskId, providerTaskIds));
  return new Set(rows.map((row) => row.providerTaskId));
}

/** When a provider task was dispatched — the start of its measurement. */
export async function findEnqueuedAt(
  providerTaskId: string,
): Promise<Date | null> {
  const rows = await db
    .select({ enqueuedAt: serpTaskLog.enqueuedAt })
    .from(serpTaskLog)
    .where(eq(serpTaskLog.providerTaskId, providerTaskId))
    .limit(1);
  return rows[0]?.enqueuedAt ?? null;
}

/**
 * Every task row for a set of technical units enqueued in `[from, to)`,
 * oldest first. Consumed by the admin SERP coverage diagnosis, which lines
 * tasks up against the `serp_rankings` rows they did (or did not) produce.
 */
export async function listBySerpKeywordIdsEnqueuedInRange(
  serpKeywordIds: number[],
  from: Date,
  to: Date,
): Promise<SerpTaskLogRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select()
    .from(serpTaskLog)
    .where(
      and(
        inArray(serpTaskLog.serpKeywordId, serpKeywordIds),
        gte(serpTaskLog.enqueuedAt, from),
        lt(serpTaskLog.enqueuedAt, to),
      ),
    )
    .orderBy(asc(serpTaskLog.enqueuedAt));
}
