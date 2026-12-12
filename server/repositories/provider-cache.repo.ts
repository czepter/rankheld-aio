import { and, eq, gt, isNull, lte, notExists, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  providerResponseCache,
  researchSearchAnswers,
} from "#server/db/schema.postgres";

export type ProviderCacheRow = typeof providerResponseCache.$inferSelect;

/** One key of one scope; `projectId: null` is the system scope. */
function inScope(projectId: number | null, cacheKey: string) {
  return and(
    projectId === null
      ? isNull(providerResponseCache.projectId)
      : eq(providerResponseCache.projectId, projectId),
    eq(providerResponseCache.cacheKey, cacheKey),
  );
}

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
        inScope(projectId, cacheKey),
        gt(providerResponseCache.expiresAt, now),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The stored row of a scope, expired or not. Only for showing a paid result
 * again: whether a request is free is decided with `findValid`.
 */
export async function findStored(
  projectId: number | null,
  cacheKey: string,
): Promise<ProviderCacheRow | null> {
  const rows = await db
    .select()
    .from(providerResponseCache)
    .where(inScope(projectId, cacheKey))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The stored rows of one request of a project whatever row count it asked for,
 * expired or not. `request` is the normalised request without its `limit`.
 */
export async function findStoredLimits(
  projectId: number,
  endpoint: string,
  request: Record<string, unknown>,
): Promise<{ limit: number; fetchedAt: Date }[]> {
  return db
    .select({
      limit: sql<number>`(${providerResponseCache.params} ->> 'limit')::int`,
      fetchedAt: providerResponseCache.fetchedAt,
    })
    .from(providerResponseCache)
    .where(
      and(
        eq(providerResponseCache.projectId, projectId),
        eq(providerResponseCache.endpoint, endpoint),
        sql`${providerResponseCache.params} - 'limit' = ${JSON.stringify(request)}::jsonb`,
      ),
    );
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

/** Deletes the expired answers that no search of a history refers to. */
export async function deleteExpired(now: Date): Promise<number> {
  const rows = await db
    .delete(providerResponseCache)
    .where(
      and(
        lte(providerResponseCache.expiresAt, now),
        notExists(
          db
            .select({ id: researchSearchAnswers.id })
            .from(researchSearchAnswers)
            .where(eq(researchSearchAnswers.cacheId, providerResponseCache.id)),
        ),
      ),
    )
    .returning({ id: providerResponseCache.id });
  return rows.length;
}

export async function countAll(): Promise<number> {
  const rows = await db
    .select({ n: sql<string>`count(*)` })
    .from(providerResponseCache);
  return Number(rows[0]?.n ?? 0);
}
