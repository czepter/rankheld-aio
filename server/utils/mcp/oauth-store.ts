import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  mcpOauthAuthorizationCodes,
  mcpOauthClients,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
} from "#server/db/schema.postgres";

import type {
  ConsentRecord,
  ConsentWithClientInfo,
  McpAuthorizationCodeRecord,
  McpOAuthClientRecord,
  McpOAuthStore,
  McpRefreshTokenRecord,
} from "./oauth";

function first<T>(rows: T[]) {
  return rows[0] ?? null;
}

function toClientRecord(
  row: typeof mcpOauthClients.$inferSelect,
): McpOAuthClientRecord {
  return {
    clientId: row.clientId,
    clientSecretHash: row.clientSecretHash,
    clientName: row.clientName,
    verifiedOrigin: row.verifiedOrigin,
    redirectUris: row.redirectUris,
    grantTypes: row.grantTypes,
    responseTypes: row.responseTypes,
    scope: row.scope,
    tokenEndpointAuthMethod: row.tokenEndpointAuthMethod,
    createdByUserId: row.createdByUserId,
    revokedAt: row.revokedAt,
  };
}

function toCodeRecord(
  row: typeof mcpOauthAuthorizationCodes.$inferSelect,
): McpAuthorizationCodeRecord {
  return {
    codeHash: row.codeHash,
    clientId: row.clientId,
    userId: row.userId,
    redirectUri: row.redirectUri,
    codeChallenge: row.codeChallenge,
    codeChallengeMethod: row.codeChallengeMethod,
    resource: row.resource,
    scope: row.scope,
    consentId: row.consentId,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
  };
}

function toRefreshTokenRecord(
  row: typeof mcpOauthRefreshTokens.$inferSelect,
): McpRefreshTokenRecord {
  return {
    tokenHash: row.tokenHash,
    familyId: row.familyId,
    clientId: row.clientId,
    userId: row.userId,
    resource: row.resource,
    scope: row.scope,
    expiresAt: row.expiresAt,
    rotatedAt: row.rotatedAt,
    revokedAt: row.revokedAt,
  };
}

function toConsentRecord(
  row: typeof mcpOauthConsents.$inferSelect,
): ConsentRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    userId: row.userId,
    resource: row.resource,
    scope: row.scope,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}

export function createPostgresMcpOAuthStore(): McpOAuthStore {
  return {
    async createClient(input) {
      const rows = await db
        .insert(mcpOauthClients)
        .values({
          clientId: input.clientId,
          clientSecretHash: input.clientSecretHash,
          clientName: input.clientName,
          verifiedOrigin: input.verifiedOrigin,
          redirectUris: input.redirectUris,
          grantTypes: input.grantTypes,
          responseTypes: input.responseTypes,
          scope: input.scope,
          tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
          createdByUserId: input.createdByUserId,
        })
        .returning();
      return toClientRecord(rows[0]!);
    },
    async findClient(clientId) {
      const rows = await db
        .select()
        .from(mcpOauthClients)
        .where(eq(mcpOauthClients.clientId, clientId))
        .limit(1);
      const row = first(rows);
      return row ? toClientRecord(row) : null;
    },
    async createAuthorizationCode(input) {
      const rows = await db
        .insert(mcpOauthAuthorizationCodes)
        .values(input)
        .returning();
      return toCodeRecord(rows[0]!);
    },
    async findAuthorizationCodeByHash(codeHash) {
      const rows = await db
        .select()
        .from(mcpOauthAuthorizationCodes)
        .where(eq(mcpOauthAuthorizationCodes.codeHash, codeHash))
        .limit(1);
      const row = first(rows);
      return row ? toCodeRecord(row) : null;
    },
    async markAuthorizationCodeUsed(codeHash, usedAt) {
      await db
        .update(mcpOauthAuthorizationCodes)
        .set({ usedAt })
        .where(eq(mcpOauthAuthorizationCodes.codeHash, codeHash));
    },
    async createRefreshToken(input) {
      const rows = await db
        .insert(mcpOauthRefreshTokens)
        .values(input)
        .returning();
      return toRefreshTokenRecord(rows[0]!);
    },
    async findRefreshTokenByHash(tokenHash) {
      const rows = await db
        .select()
        .from(mcpOauthRefreshTokens)
        .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash))
        .limit(1);
      const row = first(rows);
      return row ? toRefreshTokenRecord(row) : null;
    },
    async rotateRefreshToken(tokenHash, rotatedAt) {
      await db
        .update(mcpOauthRefreshTokens)
        .set({ rotatedAt })
        .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash));
    },
    async revokeRefreshTokenFamily(familyId, revokedAt) {
      await db
        .update(mcpOauthRefreshTokens)
        .set({ revokedAt })
        .where(eq(mcpOauthRefreshTokens.familyId, familyId));
    },
    async revokeRefreshToken(tokenHash, revokedAt) {
      await db
        .update(mcpOauthRefreshTokens)
        .set({ revokedAt })
        .where(eq(mcpOauthRefreshTokens.tokenHash, tokenHash));
    },
    async findActiveConsent(clientId, userId, resource) {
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
      const row = first(rows);
      return row ? toConsentRecord(row) : null;
    },
    async createConsent(input) {
      await db
        .update(mcpOauthConsents)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(mcpOauthConsents.clientId, input.clientId),
            eq(mcpOauthConsents.userId, input.userId),
            eq(mcpOauthConsents.resource, input.resource),
            isNull(mcpOauthConsents.revokedAt),
          ),
        );
      const rows = await db
        .insert(mcpOauthConsents)
        .values({
          clientId: input.clientId,
          userId: input.userId,
          resource: input.resource,
          scope: input.scope,
        })
        .returning();
      return toConsentRecord(rows[0]!);
    },
    async revokeConsentAndTokens(clientId, userId) {
      const revokedAt = new Date();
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
    },
    async listActiveConsentsForUser(userId) {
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
      return rows as ConsentWithClientInfo[];
    },
  };
}
