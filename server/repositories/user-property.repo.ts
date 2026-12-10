import { and, eq, sql } from "drizzle-orm";

import { db, runInTransaction } from "#server/db";
import { userProperties } from "#server/db/schema.postgres";

/**
 * `user_properties` is a (user_id, key) -> jsonb store for per-user UI
 * preferences. Split out of server/utils/user-properties.ts (spec 5.1); the
 * key allow-list, defaults and value normalization stayed behind in the
 * service, because none of that is persistence.
 */

export type UserPropertyRow = typeof userProperties.$inferSelect;

/**
 * The stored value for one (user, key), or `null` when the user has never
 * set it. `null` rather than `undefined`, matching this layer's convention
 * (see server/repositories/__tests__/find-by-id-convention.test.ts).
 *
 * A stored value can itself be JSON `null`, which is why this returns the
 * whole row rather than the bare value — the caller could not otherwise tell
 * "never set" from "set to null", and those two mean different things: only
 * the first falls back to the key's default.
 */
export async function findByUserAndKey(
  userId: string,
  key: string,
): Promise<UserPropertyRow | null> {
  const rows = await db
    .select()
    .from(userProperties)
    .where(and(eq(userProperties.userId, userId), eq(userProperties.key, key)))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Insert-or-replace one (user, key). The conflict target is the table's
 * composite primary key, so a second write for the same pair updates rather
 * than failing.
 */
export async function upsert(
  userId: string,
  key: string,
  value: unknown,
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(userProperties)
    .values({ userId, key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: [userProperties.userId, userProperties.key],
      set: { value, updatedAt: now },
    });
}

/**
 * Read-modify-write of one (user, key) under a transaction lock, so two
 * concurrent saves apply one after the other instead of the later one
 * overwriting the earlier with a stale merge. `compute` gets the stored value
 * (`undefined` when never set) and returns what to store and to hand back.
 */
export async function modify<T>(
  userId: string,
  key: string,
  compute: (stored: unknown) => { value: unknown; result: T },
  now: Date = new Date(),
): Promise<T> {
  return runInTransaction(async () => {
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`${userId}:${key}`}))`,
    );
    const row = await findByUserAndKey(userId, key);
    const { value, result } = compute(row?.value);
    await upsert(userId, key, value, now);
    return result;
  });
}
