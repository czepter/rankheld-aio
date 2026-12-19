import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  mcpOauthAuthorizationCodes,
  mcpOauthClients,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
} from "#server/db/schema.postgres";

/**
 * Raw Drizzle CRUD for the MCP OAuth tables — moved verbatim out of
 * server/utils/mcp/oauth-store.ts (sub-project 5, workers-onto-service-layer:
 * server/utils/mcp/** is an adapter layer by this codebase's architecture
 * even though it lives under `utils`, so its persistence had to move behind
 * a repository same as any other adapter). Every function here is an
 * unmodified copy of the query oauth-store.ts used to run inline; the
 * row→record mapping also moved here so oauth-store.ts's
 * `createPostgresMcpOAuthStore()` is now a pure delegation to these
 * functions with no #server/db import of its own.
 */

export type McpOauthClientRow = typeof mcpOauthClients.$inferSelect;
export type NewMcpOauthClient = typeof mcpOauthClients.$inferInsert;
export type McpOauthAuthorizationCodeRow =
  typeof mcpOauthAuthorizationCodes.$inferSelect;
export type NewMcpOauthAuthorizationCode =
  typeof mcpOauthAuthorizationCodes.$inferInsert;
export type McpOauthRefreshTokenRow = typeof mcpOauthRefreshTokens.$inferSelect;
export type NewMcpOauthRefreshToken = typeof mcpOauthRefreshTokens.$inferInsert;
export type McpOauthConsentRow = typeof mcpOauthConsents.$inferSelect;

export async function insertClient(
  values: NewMcpOauthClient,
): Promise<McpOauthClientRow> {
  const rows = await db.insert(mcpOauthClients).values(values).returning();
  return rows[0]!;
}

export async function findClientById(
  clientId: string,
): Promise<McpOauthClientRow | null> {
  const rows = await db
    .select()
    .from(mcpOauthClients)
    .where(eq(mcpOauthClients.clientId, clientId))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertAuthorizationCode(
  values: NewMcpOauthAuthorizationCode,
): Promise<McpOauthAuthorizationCodeRow> {
  const rows = await db
    .insert(mcpOauthAuthorizationCodes)
    .values(values)
    .returning();
  return rows[0]!;
}

export async function findAuthorizationCodeByHash(
  codeHash: string,
): Promise<McpOauthAuthorizationCodeRow | null> {
  const rows = await db
    .select()
    .from(mcpOauthAuthorizationCodes)
    .where(eq(mcpOauthAuthorizationCodes.codeHash, codeHash))
    .limit(1);
  return rows[0] ?? null;
}

export async function markAuthorizationCodeUsed(
  codeHash: string,
  usedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthAuthorizationCodes)
    .set({ usedAt })
    .where(eq(mcpOauthAuthorizationCodes.codeHash, codeHash));
}

export async function insertRefreshToken(
  values: NewMcpOauthRefreshToken,
): Promise<McpOauthRefreshTokenRow> {
  const rows = await db
    .insert(mcpOauthRefreshTokens)
    .values(values)
    .returning();
  return rows[0]!;
}

export async function findRefreshTokenByHash(
  tokenHash: string,
): Promise<McpOauthRefreshTokenRow | null> {
  const rows = await db
    .select()
    .from(mcpOauthRefreshTokens)
    .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash))
    .limit(1);
  return rows[0] ?? null;
}

export async function rotateRefreshToken(
  tokenHash: string,
  rotatedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthRefreshTokens)
    .set({ rotatedAt })
    .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash));
}

export async function revokeRefreshTokenFamily(
  familyId: string,
  revokedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthRefreshTokens)
    .set({ revokedAt })
    .where(eq(mcpOauthRefreshTokens.familyId, familyId));
}

export async function revokeRefreshToken(
  tokenHash: string,
  revokedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthRefreshTokens)
    .set({ revokedAt })
    .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash));
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a consent's owner
 * fields by its numeric id, for
 * server/api/account/mcp/consents/[id].delete.ts. Moved verbatim from that
 * adapter's inline `db.select({clientId, userId}).from(mcpOauthConsents)
 * .where(eq(mcpOauthConsents.id, id)).limit(1)` call.
 */
export type McpOauthConsentOwnerRow = { clientId: string; userId: string };

export async function findConsentOwnerById(
  id: number,
): Promise<McpOauthConsentOwnerRow | null> {
  const rows = await db
    .select({
      clientId: mcpOauthConsents.clientId,
      userId: mcpOauthConsents.userId,
    })
    .from(mcpOauthConsents)
    .where(eq(mcpOauthConsents.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findActiveConsent(
  clientId: string,
  userId: string,
  resource: string,
): Promise<McpOauthConsentRow | null> {
  const rows = await db
    .select()
    .from(mcpOauthConsents)
    .where(
      and(
        eq(mcpOauthConsents.clientId, clientId),
        eq(mcpOauthConsents.userId, userId),
        eq(mcpOauthConsents.resource, resource),
        isNull(mcpOauthConsents.revokedAt),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function revokeActiveConsents(
  clientId: string,
  userId: string,
  resource: string,
  revokedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthConsents)
    .set({ revokedAt })
    .where(
      and(
        eq(mcpOauthConsents.clientId, clientId),
        eq(mcpOauthConsents.userId, userId),
        eq(mcpOauthConsents.resource, resource),
        isNull(mcpOauthConsents.revokedAt),
      ),
    );
}

export async function insertConsent(values: {
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
}): Promise<McpOauthConsentRow> {
  const rows = await db.insert(mcpOauthConsents).values(values).returning();
  return rows[0]!;
}

export async function revokeConsentsForClientAndUser(
  clientId: string,
  userId: string,
  revokedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthConsents)
    .set({ revokedAt })
    .where(
      and(
        eq(mcpOauthConsents.clientId, clientId),
        eq(mcpOauthConsents.userId, userId),
        isNull(mcpOauthConsents.revokedAt),
      ),
    );
}

export async function revokeRefreshTokensForClientAndUser(
  clientId: string,
  userId: string,
  revokedAt: Date,
): Promise<void> {
  await db
    .update(mcpOauthRefreshTokens)
    .set({ revokedAt })
    .where(
      and(
        eq(mcpOauthRefreshTokens.clientId, clientId),
        eq(mcpOauthRefreshTokens.userId, userId),
        isNull(mcpOauthRefreshTokens.revokedAt),
      ),
    );
}

/**
 * Sets the scope of one active consent of this user and of the refresh tokens
 * the client holds under it, so a refresh hands out the edited rights. Rotated
 * tokens are spent and stay as they were.
 */
export async function updateActiveConsentScope(
  consentId: number,
  userId: string,
  scope: string,
): Promise<McpOauthConsentRow | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(mcpOauthConsents)
      .set({ scope })
      .where(
        and(
          eq(mcpOauthConsents.id, consentId),
          eq(mcpOauthConsents.userId, userId),
          isNull(mcpOauthConsents.revokedAt),
        ),
      )
      .returning();
    const consent = rows[0];
    if (!consent) return null;
    await tx
      .update(mcpOauthRefreshTokens)
      .set({ scope })
      .where(
        and(
          eq(mcpOauthRefreshTokens.clientId, consent.clientId),
          eq(mcpOauthRefreshTokens.userId, userId),
          eq(mcpOauthRefreshTokens.resource, consent.resource),
          isNull(mcpOauthRefreshTokens.revokedAt),
          isNull(mcpOauthRefreshTokens.rotatedAt),
        ),
      );
    return consent;
  });
}

/** Revokes every consent and refresh token a user holds, across all clients. */
export async function revokeAllForUser(
  userId: string,
  revokedAt: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(mcpOauthConsents)
      .set({ revokedAt })
      .where(
        and(
          eq(mcpOauthConsents.userId, userId),
          isNull(mcpOauthConsents.revokedAt),
        ),
      );
    await tx
      .update(mcpOauthRefreshTokens)
      .set({ revokedAt })
      .where(
        and(
          eq(mcpOauthRefreshTokens.userId, userId),
          isNull(mcpOauthRefreshTokens.revokedAt),
        ),
      );
  });
}

export type ActiveConsentWithClientInfoRow = McpOauthConsentRow & {
  clientName: string;
  verifiedOrigin: string | null;
  clientScope: string;
};

export async function listActiveConsentsForUser(
  userId: string,
): Promise<ActiveConsentWithClientInfoRow[]> {
  const rows = await db
    .select({
      id: mcpOauthConsents.id,
      clientId: mcpOauthConsents.clientId,
      userId: mcpOauthConsents.userId,
      resource: mcpOauthConsents.resource,
      scope: mcpOauthConsents.scope,
      createdAt: mcpOauthConsents.createdAt,
      revokedAt: mcpOauthConsents.revokedAt,
      clientName: mcpOauthClients.clientName,
      verifiedOrigin: mcpOauthClients.verifiedOrigin,
      clientScope: mcpOauthClients.scope,
    })
    .from(mcpOauthConsents)
    .innerJoin(
      mcpOauthClients,
      eq(mcpOauthClients.clientId, mcpOauthConsents.clientId),
    )
    .where(
      and(
        eq(mcpOauthConsents.userId, userId),
        isNull(mcpOauthConsents.revokedAt),
      ),
    )
    .orderBy(desc(mcpOauthConsents.createdAt));
  return rows as ActiveConsentWithClientInfoRow[];
}
