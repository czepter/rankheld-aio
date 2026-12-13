import * as tokenConnectionRepo from "#server/repositories/analytics-token-connection.repo";
import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import type { GaConnectionRow } from "#server/repositories/ga-connection.repo";
import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import { componentLogger } from "#server/infra/logger";

import { getGaTransport, type GaTokenSource } from "./ga-transport";

const log = componentLogger("gaGrants");

/** A consent nobody picked a property for within this time is abandoned. */
export const GA_ABANDONED_CONSENT_MS = 60 * 60 * 1000;

/**
 * Analytics and Search Console share one OAuth client, and Google's revoke ends
 * the user's whole grant to that client. So the grant is revoked at Google only
 * when nothing else of this user depends on it: no Search Console connection and
 * no other analytics connection. A consent that no project uses yet counts too:
 * its owner may be about to pick a property. In every other case the tokens are
 * only deleted here.
 *
 * `excludeIds` are the connections being released right now.
 */
export async function mayRevokeGrant(
  userId: string,
  excludeIds: number[],
): Promise<boolean> {
  const [hasOtherGa, hasGsc] = await Promise.all([
    gaConnectionRepo.hasOther(userId, excludeIds),
    gscConnectionRepo.existsForUser(userId),
  ]);
  return !hasOtherGa && !hasGsc;
}

/** Revokes one token set at Google, best effort. Returns whether it worked. */
export async function revokeTokens(source: GaTokenSource): Promise<boolean> {
  try {
    const transport = await getGaTransport(source);
    await transport.revoke();
    return true;
  } catch (error) {
    log.warn({ err: error }, "could not revoke the analytics grant at Google");
    return false;
  }
}

/**
 * Deletes connections that no property uses any more. The grant is revoked
 * first (the revoke needs the tokens) when `mayRevokeGrant` allows it. Never
 * throws for a failed revoke: it must not keep the user from disconnecting.
 */
export async function releaseGaConnections(
  userId: string,
  connections: GaConnectionRow[],
): Promise<{ deleted: number; revoked: boolean }> {
  if (connections.length === 0) return { deleted: 0, revoked: false };
  const ids = connections.map((connection) => connection.id);

  let revoked = false;
  if (await mayRevokeGrant(userId, ids)) {
    for (const connection of connections) {
      revoked = (await revokeTokens(connection)) || revoked;
    }
  }

  const deleted = await gaConnectionRepo.deleteByIdsForUserReturning(
    ids,
    userId,
  );
  return { deleted: deleted.length, revoked };
}

/**
 * Releases the user's consents that were never bound to a property (or that a
 * reconnect replaced) and are older than the grace period.
 */
export async function pruneAbandonedGaConnections(
  userId: string,
  options: { excludeIds?: number[]; now?: Date } = {},
): Promise<{ deleted: number; revoked: boolean }> {
  const now = options.now ?? new Date();
  const stale = await gaConnectionRepo.listUnusedByUser(userId, {
    createdBefore: new Date(now.getTime() - GA_ABANDONED_CONSENT_MS),
    excludeIds: options.excludeIds,
  });
  return releaseGaConnections(userId, stale);
}

/**
 * The nightly sweep: the same pruning for every user who has an abandoned
 * consent, so an unused refresh token does not stay until that user touches
 * analytics again. One user's failure does not stop the others.
 */
export async function pruneAllAbandonedGaConnections(
  now: Date = new Date(),
): Promise<number> {
  const userIds = await gaConnectionRepo.listUserIdsWithUnused(
    new Date(now.getTime() - GA_ABANDONED_CONSENT_MS),
  );
  let deleted = 0;
  for (const userId of userIds) {
    try {
      deleted += (await pruneAbandonedGaConnections(userId, { now })).deleted;
    } catch (error) {
      log.warn({ err: error }, "could not prune abandoned analytics consents");
    }
  }
  return deleted;
}

/**
 * A token nobody picked a site for is not kept longer than a consent. Tokens
 * are only deleted here: the source offers no way to take them back.
 */
export async function pruneAbandonedTokenConnections(
  userId?: string,
  now: Date = new Date(),
): Promise<number> {
  return tokenConnectionRepo.deleteAbandoned(
    new Date(now.getTime() - GA_ABANDONED_CONSENT_MS),
    userId,
  );
}
