import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  analyticsTokenConnections,
  bingConnections,
  gaConnections,
  gscConnections,
  mcpApiKeys,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
  projectAnalyticsSources,
  projectBingSites,
  projectGscProperties,
  projectMembers,
} from "#server/db/schema.postgres";
import { hasAccess } from "#server/repositories/project.repo";

export type MemberRemoval = {
  /** False when the person was no member (already removed). */
  removed: boolean;
  /**
   * False when the person still reaches the project another way (ADR-013: a
   * team). Nothing was cleaned up then, and no stream is to be closed.
   */
  accessEnded: boolean;
  /** API keys that no longer list this project in their selection. */
  apiKeysNarrowed: number;
  /** Provider links of this project that were released. */
  connectionsReleased: number;
  /** The person kept no access anywhere, so their agent grants were revoked. */
  oauthRevoked: boolean;
};

export type AccessPair = { userId: string; projectId: number };

export type AccessCleanup = {
  /** The pairs that really have no access left. Close their event streams. */
  lost: AccessPair[];
  apiKeysNarrowed: number;
  connectionsReleased: number;
  /** People left with no access anywhere, whose agent grants were revoked. */
  oauthRevokedUserIds: string[];
};

/**
 * Releases every provider link of a project that runs over one person's own
 * Google, Bing or analytics connection (`*_connection_id = null`). The stored
 * data stays; the project shows "not connected" until someone connects it.
 * Returns how many links were released. Runs inside the caller's transaction.
 */
export async function releaseProviderLinks(
  tx: Pick<typeof db, "select" | "update">,
  projectId: number,
  userId: string,
): Promise<number> {
  const released = [
    await tx
      .update(projectGscProperties)
      .set({ gscConnectionId: null })
      .where(
        and(
          eq(projectGscProperties.projectId, projectId),
          inArray(
            projectGscProperties.gscConnectionId,
            tx
              .select({ id: gscConnections.id })
              .from(gscConnections)
              .where(eq(gscConnections.userId, userId)),
          ),
        ),
      )
      .returning({ id: projectGscProperties.id }),
    await tx
      .update(projectBingSites)
      .set({ bingConnectionId: null })
      .where(
        and(
          eq(projectBingSites.projectId, projectId),
          inArray(
            projectBingSites.bingConnectionId,
            tx
              .select({ id: bingConnections.id })
              .from(bingConnections)
              .where(eq(bingConnections.userId, userId)),
          ),
        ),
      )
      .returning({ id: projectBingSites.id }),
    await tx
      .update(projectAnalyticsSources)
      .set({ gaConnectionId: null })
      .where(
        and(
          eq(projectAnalyticsSources.projectId, projectId),
          inArray(
            projectAnalyticsSources.gaConnectionId,
            tx
              .select({ id: gaConnections.id })
              .from(gaConnections)
              .where(eq(gaConnections.userId, userId)),
          ),
        ),
      )
      .returning({ id: projectAnalyticsSources.id }),
    await tx
      .update(projectAnalyticsSources)
      .set({ tokenConnectionId: null })
      .where(
        and(
          eq(projectAnalyticsSources.projectId, projectId),
          inArray(
            projectAnalyticsSources.tokenConnectionId,
            tx
              .select({ id: analyticsTokenConnections.id })
              .from(analyticsTokenConnections)
              .where(eq(analyticsTokenConnections.userId, userId)),
          ),
        ),
      )
      .returning({ id: projectAnalyticsSources.id }),
  ];
  return released.reduce((sum, rows) => sum + rows.length, 0);
}

/**
 * Everything that ends with a person's access (ADR-012 §5, ADR-013), for any
 * way of losing it: removed from or leaving a project or a team, a project
 * taken out of a team or handed over, a team deleted.
 *
 * The caller first takes the source of access away, then, in the same
 * transaction, passes every pair of person and project this may have affected.
 * Pairs that still have another access are left alone; for the others:
 *
 * 1. the project is taken out of the person's API-key selections (a key with
 *    no selection keeps working for what the person can still reach);
 * 2. provider links on this project that run over the person's own Google,
 *    Bing or analytics connection are released (`*_connection_id = null`), the
 *    stored data stays;
 * 3. when the person no longer reaches any project, their agent consents and
 *    refresh tokens are revoked. Those grants belong to the person and a
 *    client, not to a project, so while the person keeps another project they
 *    stay, and every call still re-reads access.
 *
 * The caller closes the event streams of the `lost` pairs after the commit.
 */
export async function cleanUpLostAccess(
  tx: Pick<typeof db, "select" | "update" | "execute">,
  pairs: readonly AccessPair[],
  now: Date,
): Promise<AccessCleanup> {
  /* Two sources of one person's access may end at the same moment, and neither
     transaction sees the other's uncommitted delete: each would find the other
     source and skip the cleanup. A lock per person, taken after the caller's
     delete, makes the second one look again after the first committed. Sorted,
     so two multi-person cleanups cannot deadlock on it. */
  for (const userId of [...new Set(pairs.map((pair) => pair.userId))].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`access:${userId}`}))`,
    );
  }

  const lost: AccessPair[] = [];
  let apiKeysNarrowed = 0;
  let connectionsReleased = 0;
  for (const { userId, projectId } of pairs) {
    if (await hasAccess(tx, userId, projectId)) continue;
    lost.push({ userId, projectId });

    const narrowed = await tx
      .update(mcpApiKeys)
      .set({
        projectIds: sql`array_remove(${mcpApiKeys.projectIds}, ${projectId}::bigint)`,
      })
      .where(
        and(
          eq(mcpApiKeys.userId, userId),
          sql`${projectId}::bigint = ANY(${mcpApiKeys.projectIds})`,
        ),
      )
      .returning({ id: mcpApiKeys.id });
    apiKeysNarrowed += narrowed.length;

    connectionsReleased += await releaseProviderLinks(tx, projectId, userId);
  }

  const oauthRevokedUserIds: string[] = [];
  for (const userId of new Set(lost.map((pair) => pair.userId))) {
    if (await hasAccess(tx, userId)) continue;
    oauthRevokedUserIds.push(userId);
    await tx
      .update(mcpOauthConsents)
      .set({ revokedAt: now })
      .where(
        and(
          eq(mcpOauthConsents.userId, userId),
          isNull(mcpOauthConsents.revokedAt),
        ),
      );
    await tx
      .update(mcpOauthRefreshTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(mcpOauthRefreshTokens.userId, userId),
          isNull(mcpOauthRefreshTokens.revokedAt),
        ),
      );
  }

  return { lost, apiKeysNarrowed, connectionsReleased, oauthRevokedUserIds };
}

/**
 * A person leaves a project or is removed from it, in one transaction so no
 * half-removed member can exist: the membership row goes, so that source of
 * access ends with this commit, and `cleanUpLostAccess` does the rest unless a
 * team still gives the person the project.
 */
export async function removeMember(input: {
  projectId: number;
  userId: string;
  now: Date;
}): Promise<MemberRemoval> {
  const { projectId, userId, now } = input;
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(projectMembers.userId, userId),
        ),
      )
      .returning({ id: projectMembers.id });
    if (deleted.length === 0) {
      return {
        removed: false,
        accessEnded: false,
        apiKeysNarrowed: 0,
        connectionsReleased: 0,
        oauthRevoked: false,
      };
    }

    const cleanup = await cleanUpLostAccess(tx, [{ userId, projectId }], now);
    return {
      removed: true,
      accessEnded: cleanup.lost.length > 0,
      apiKeysNarrowed: cleanup.apiKeysNarrowed,
      connectionsReleased: cleanup.connectionsReleased,
      oauthRevoked: cleanup.oauthRevokedUserIds.length > 0,
    };
  });
}
