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
  projects,
} from "#server/db/schema.postgres";

export type MemberRemoval = {
  /** False when the person was no member (already removed). */
  removed: boolean;
  /** API keys that no longer list this project in their selection. */
  apiKeysNarrowed: number;
  /** Provider links of this project that were released. */
  connectionsReleased: number;
  /** The person kept no access anywhere, so their agent grants were revoked. */
  oauthRevoked: boolean;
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
 * Everything that ends when a person leaves a project or is removed from it
 * (ADR-012 §5), in one transaction so no half-removed member can exist:
 *
 * 1. the membership row goes, so access ends with this commit;
 * 2. the project is taken out of the person's API-key selections (a key with
 *    no selection keeps working for what the person can still reach);
 * 3. provider links on this project that run over the person's own Google,
 *    Bing or analytics connection are released (`*_connection_id = null`), the
 *    stored data stays;
 * 4. when the person no longer reaches any project, their agent consents and
 *    refresh tokens are revoked. Those grants belong to the person and a
 *    client, not to a project, so while the person keeps another project they
 *    stay, and every call still re-reads membership.
 *
 * The caller closes open event streams after this commit.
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
        apiKeysNarrowed: 0,
        connectionsReleased: 0,
        oauthRevoked: false,
      };
    }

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

    const connectionsReleased = await releaseProviderLinks(
      tx,
      projectId,
      userId,
    );

    const [stillOwns] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.userId, userId))
      .limit(1);
    const [stillMember] = stillOwns
      ? [undefined]
      : await tx
          .select({ id: projectMembers.id })
          .from(projectMembers)
          .where(eq(projectMembers.userId, userId))
          .limit(1);
    const keepsAccess = Boolean(stillOwns ?? stillMember);

    if (!keepsAccess) {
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

    return {
      removed: true,
      apiKeysNarrowed: narrowed.length,
      connectionsReleased,
      oauthRevoked: !keepsAccess,
    };
  });
}
