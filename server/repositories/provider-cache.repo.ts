import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { providerResponseCache } from "#server/db/schema.postgres";

export type ProviderCacheRow = typeof providerResponseCache.$inferSelect;

/**
 * The live cache row of a scope, or null. `projectId: null` is the system
 * scope. The scope filter is part of every lookup: there is no shared tier.
 */
export async function findValid(
  projectId: number | null,
  cacheKey: string,
  now: Date,
): Promise<ProviderCacheRow | null> {
  const rows = await db
    .select()
    .from(providerResponseCache)
    .where(
      and(
        projectId === null
          ? isNull(providerResponseCache.projectId)
          : eq(providerResponseCache.projectId, projectId),
        eq(providerResponseCache.cacheKey, cacheKey),
        gt(providerResponseCache.expiresAt, now),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function upsert(
  row: typeof providerResponseCache.$inferInsert,
): Promise<void> {
  await db
    .insert(providerResponseCache)
    .values(row)
    .onConflictDoUpdate({
      target: [providerResponseCache.projectId, providerResponseCache.cacheKey],
      set: {
        provider: row.provider,
        endpoint: row.endpoint,
        feature: row.feature,
        params: row.params,
        payload: row.payload,
        costUsd: row.costUsd,
        ledgerEntryId: row.ledgerEntryId ?? null,
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      },
    });
}

export async function deleteExpired(now: Date): Promise<number> {
  const rows = await db
    .delete(providerResponseCache)
    .where(lte(providerResponseCache.expiresAt, now))
    .returning({ id: providerResponseCache.id });
  return rows.length;
}

export async function countAll(): Promise<number> {
  const rows = await db
    .select({ n: sql<string>`count(*)` })
    .from(providerResponseCache);
  return Number(rows[0]?.n ?? 0);
}
