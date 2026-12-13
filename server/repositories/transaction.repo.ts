import { runInTransaction } from "#server/db";

/**
 * Runs `fn` in one database transaction. Every repository call made inside it,
 * however deep in the call chain, takes part in it, so a service that must keep
 * several writes together (the ledger entry, its charges and rollups, the cache
 * row) can do so without touching `#server/db` itself.
 */
export function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return runInTransaction(fn);
}
