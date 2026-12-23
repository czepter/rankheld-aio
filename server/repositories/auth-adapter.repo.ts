import { AsyncLocalStorage } from "node:async_hooks";

import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db, runInTransaction } from "#server/db";
import {
  account,
  session,
  user,
  verification,
} from "#server/db/schema.postgres";

import { componentLogger } from "#server/infra/logger";

const log = componentLogger("authAdapter");

/** Work of the running auth transaction that must wait for its commit. */
const afterCommit = new AsyncLocalStorage<(() => Promise<void>)[]>();

/**
 * Better Auth opens its transaction through this, so that the repository calls
 * made from its hooks (which use `db`) run in the same one and roll back with
 * it, instead of waiting for a second connection.
 */
async function authTransaction<T>(
  fn: (tx: typeof db) => Promise<T>,
): Promise<T> {
  /* Already inside one: a savepoint, not a second connection. */
  if (afterCommit.getStore()) return db.transaction(() => fn(db));
  const queue: (() => Promise<void>)[] = [];
  const result = await runInTransaction(() =>
    afterCommit.run(queue, () => fn(db)),
  );
  for (const work of queue) {
    try {
      await work();
    } catch (err) {
      log.error({ err }, "work after an auth transaction failed");
    }
  }
  return result;
}

/**
 * Runs `work` once the current auth transaction has committed, at once outside
 * one. For slow calls such as mail, which must not hold a connection.
 */
export async function deferUntilAuthCommit(
  work: () => Promise<void>,
): Promise<void> {
  const queue = afterCommit.getStore();
  if (queue) queue.push(work);
  else await work();
}

const transactionalDb = new Proxy(db, {
  get(target, property) {
    if (property === "transaction") return authTransaction;
    /* `db` binds what it hands out to the handle in force. */
    return Reflect.get(target, property, target);
  },
});

/**
 * Better Auth's persistence adapter.
 *
 * This exists so server/utils/auth.ts does not have to import `db` and the
 * table objects itself (spec 5.1). Better Auth owns these four tables end to
 * end — it issues its own INSERT/SELECT/UPDATE against them and there is no
 * seam at which a hand-written repository function could intercept that — so
 * handing it the Drizzle client is irreducible. What is not irreducible is
 * *where* that happens: the repository layer is where a database handle
 * legitimately lives, and keeping it here means the layering rule needs no
 * exemption for the auth module.
 *
 * Only these four tables are exposed. Better Auth cannot reach `projects`,
 * `gsc_connections` or anything else through this adapter.
 */
export function authDatabaseAdapter() {
  return drizzleAdapter(transactionalDb, {
    provider: "pg",
    transaction: true,
    schema: { user, session, account, verification },
  });
}
