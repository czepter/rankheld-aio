import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { providerResponseCache } from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";

/**
 * Moves every stored provider answer `days` into the past and drops the hot
 * copies and request locks, as if the reader came back days later. Returns
 * nothing: a test reads the dates it expects from the rows.
 */
export async function ageAnswers(days = 3): Promise<void> {
  const back = sql.raw(`interval '${Math.trunc(days)} days'`);
  await db.update(providerResponseCache).set({
    fetchedAt: sql`${providerResponseCache.fetchedAt} - ${back}`,
    expiresAt: sql`${providerResponseCache.expiresAt} - ${back}`,
  });
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
}

/** The fetch times of the stored answers, oldest first, as ISO strings. */
export async function storedFetchTimes(): Promise<string[]> {
  const rows = await db
    .select({ fetchedAt: providerResponseCache.fetchedAt })
    .from(providerResponseCache)
    .orderBy(providerResponseCache.fetchedAt);
  return rows.map((row) => row.fetchedAt.toISOString());
}
