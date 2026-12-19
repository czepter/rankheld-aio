import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";

/** A consent no site picked up within this time is dropped. */
export const BING_ABANDONED_CONNECTION_AGE_MS = 60 * 60 * 1000;

async function pruneAbandoned(userId?: string): Promise<number> {
  const olderThan = new Date(Date.now() - BING_ABANDONED_CONNECTION_AGE_MS);
  const abandoned = await bingConnectionRepo.findAbandoned(olderThan, userId);
  return bingConnectionRepo.deleteByIds(abandoned.map((row) => row.id));
}

/** Connections of one user that never got bound to a project. */
export function pruneAbandonedBingConnections(userId: string): Promise<number> {
  return pruneAbandoned(userId);
}

/** The daily cron's global pass. */
export function pruneAllAbandonedBingConnections(): Promise<number> {
  return pruneAbandoned();
}
