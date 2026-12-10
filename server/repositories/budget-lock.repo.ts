import { sql } from "drizzle-orm";

import { db, runInTransaction } from "#server/db";

/**
 * Runs `fn` in a transaction that holds the owner's budget lock. A budget
 * check reads the owner's whole forecast and the write that follows changes
 * it, so two such sequences for the same owner must not interleave: the second
 * one waits here until the first has committed and then sees its rows.
 *
 * The lock is transaction-scoped (released on commit or rollback, never
 * leaked) and keyed by the owner, so other owners are not held up. Every `db`
 * call inside `fn` runs in the same transaction.
 */
export async function withOwnerBudgetLock<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return runInTransaction(async () => {
    await db.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    return fn();
  });
}
