import { and, desc, eq, gt, isNull, lt, or } from "drizzle-orm";

import { db } from "#server/db";
import { mcpApiKeys, user } from "#server/db/schema.postgres";

export type McpApiKeyRow = typeof mcpApiKeys.$inferSelect;
export type NewMcpApiKey = typeof mcpApiKeys.$inferInsert;

export async function insert(values: NewMcpApiKey): Promise<McpApiKeyRow> {
  const rows = await db.insert(mcpApiKeys).values(values).returning();
  return rows[0]!;
}

export async function listUnrevokedByUser(
  userId: string,
): Promise<McpApiKeyRow[]> {
  return db
    .select()
    .from(mcpApiKeys)
    .where(and(eq(mcpApiKeys.userId, userId), isNull(mcpApiKeys.revokedAt)))
    .orderBy(desc(mcpApiKeys.id));
}

/**
 * The key behind a hash, only while it may be used: not revoked, not expired,
 * and its user exists and is not banned. One statement for every reason a key
 * is refused, so they cannot be told apart.
 */
export async function findUsableByHash(
  keyHash: string,
  now: Date,
): Promise<McpApiKeyRow | null> {
  const rows = await db
    .select({ key: mcpApiKeys })
    .from(mcpApiKeys)
    .innerJoin(user, eq(user.id, mcpApiKeys.userId))
    .where(
      and(
        eq(mcpApiKeys.keyHash, keyHash),
        isNull(mcpApiKeys.revokedAt),
        gt(mcpApiKeys.expiresAt, now),
        isNull(user.bannedAt),
      ),
    )
    .limit(1);
  return rows[0]?.key ?? null;
}

/** Writes only when the stored value is older than `staleBefore`. */
export async function touchLastUsed(
  id: number,
  now: Date,
  staleBefore: Date,
): Promise<void> {
  await db
    .update(mcpApiKeys)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(mcpApiKeys.id, id),
        or(
          isNull(mcpApiKeys.lastUsedAt),
          lt(mcpApiKeys.lastUsedAt, staleBefore),
        ),
      ),
    );
}

/** Returns false when the user has no such key. Revoking twice is fine. */
export async function revokeByCuidAndUser(
  cuid: string,
  userId: string,
  now: Date,
): Promise<boolean> {
  const owned = and(eq(mcpApiKeys.cuid, cuid), eq(mcpApiKeys.userId, userId));
  await db
    .update(mcpApiKeys)
    .set({ revokedAt: now })
    .where(and(owned, isNull(mcpApiKeys.revokedAt)));
  const rows = await db
    .select({ id: mcpApiKeys.id })
    .from(mcpApiKeys)
    .where(owned)
    .limit(1);
  return rows.length > 0;
}

export async function revokeAllForUser(
  userId: string,
  now: Date,
): Promise<void> {
  await db
    .update(mcpApiKeys)
    .set({ revokedAt: now })
    .where(and(eq(mcpApiKeys.userId, userId), isNull(mcpApiKeys.revokedAt)));
}
