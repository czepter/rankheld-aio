import { getRedis } from "#server/infra/redis";

/**
 * Reserve-then-send, the pattern
 * server/workers/lib/gsc-auth-expired-notification.ts established: `SET NX`
 * decides who is allowed to send, the send follows, and a failed send
 * releases the key so the next run retries.
 *
 * Redis rather than a table because the question is "has this already gone
 * out, recently" — bounded, expiring state with no reporting value. A
 * `ranking_alert` table would answer the same question and then need
 * migrations, retention and a cleanup job.
 *
 * A Redis outage must not silence notifications: callers treat a failed
 * reservation as "go ahead" and accept the duplicate. A mail arriving twice
 * is a nuisance; a ranking collapse nobody hears about is the failure this
 * whole feature exists to prevent.
 */
export async function reserveNotification(
  key: string,
  ttlSeconds: number,
): Promise<boolean> {
  const result = await getRedis().set(key, "1", "EX", ttlSeconds, "NX");
  return result === "OK";
}

export async function releaseNotification(key: string): Promise<void> {
  await getRedis().del(key);
}
