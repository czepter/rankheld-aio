import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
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
