import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";

import type {
  ConsentRecord,
  ConsentWithClientInfo,
  McpAuthorizationCodeRecord,
  McpOAuthClientRecord,
  McpOAuthStore,
  McpRefreshTokenRecord,
} from "#server/utils/mcp/oauth";

function toClientRecord(
  row: Awaited<ReturnType<typeof mcpOauthRepo.findClientById>>,
): McpOAuthClientRecord | null {
  if (!row) return null;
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
  row: NonNullable<
    Awaited<ReturnType<typeof mcpOauthRepo.findAuthorizationCodeByHash>>
  >,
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
  row: NonNullable<
    Awaited<ReturnType<typeof mcpOauthRepo.findRefreshTokenByHash>>
  >,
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
  row: NonNullable<Awaited<ReturnType<typeof mcpOauthRepo.findActiveConsent>>>,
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

/**
 * Service-layer implementation of McpOAuthStore, delegating persistence to
 * server/repositories/mcp-oauth.repo.ts (sub-project 5,
 * workers-onto-service-layer). server/utils/mcp/oauth-store.ts (an adapter
 * by this codebase's architecture, even though it lives under `utils`) now
 * just re-exports `createPostgresMcpOAuthStore` from here — adapters may not
 * import repositories directly. Every method below is a straight call to the
 * matching repository function, unchanged in behavior. See mcp-oauth.repo.ts
 * for the moved queries and
 * server/utils/mcp/__tests__/oauth-store.characterization.itest.ts for the
 * pinned behavior.
 */
export function createPostgresMcpOAuthStore(): McpOAuthStore {
  return {
    async createClient(input) {
      const row = await mcpOauthRepo.insertClient(input);
      return toClientRecord(row)!;
    },
    async findClient(clientId) {
      const row = await mcpOauthRepo.findClientById(clientId);
      return toClientRecord(row);
    },
    async createAuthorizationCode(input) {
      const row = await mcpOauthRepo.insertAuthorizationCode(input);
      return toCodeRecord(row);
    },
    async findAuthorizationCodeByHash(codeHash) {
      const row = await mcpOauthRepo.findAuthorizationCodeByHash(codeHash);
      return row ? toCodeRecord(row) : null;
    },
    async markAuthorizationCodeUsed(codeHash, usedAt) {
      return mcpOauthRepo.markAuthorizationCodeUsed(codeHash, usedAt);
    },
    async createRefreshToken(input) {
      const row = await mcpOauthRepo.insertRefreshToken(input);
      return toRefreshTokenRecord(row);
    },
    async findRefreshTokenByHash(tokenHash) {
      const row = await mcpOauthRepo.findRefreshTokenByHash(tokenHash);
      return row ? toRefreshTokenRecord(row) : null;
    },
    async rotateRefreshToken(tokenHash, rotatedAt, nextToken) {
      return mcpOauthRepo.rotateRefreshToken(tokenHash, rotatedAt, nextToken);
    },
    async revokeRefreshTokenFamily(familyId, revokedAt) {
      await mcpOauthRepo.revokeRefreshTokenFamily(familyId, revokedAt);
    },
    async revokeRefreshToken(tokenHash, revokedAt) {
      await mcpOauthRepo.revokeRefreshToken(tokenHash, revokedAt);
    },
    async findActiveConsent(clientId, userId, resource) {
      const row = await mcpOauthRepo.findActiveConsent(
        clientId,
        userId,
        resource,
      );
      return row ? toConsentRecord(row) : null;
    },
    async createConsent(input) {
      await mcpOauthRepo.revokeActiveConsents(
        input.clientId,
        input.userId,
        input.resource,
        new Date(),
      );
      const row = await mcpOauthRepo.insertConsent({
        clientId: input.clientId,
        userId: input.userId,
        resource: input.resource,
        scope: input.scope,
        // Compared with the `iat` of access tokens, so it has to come from the
        // same clock, not from the database default.
        createdAt: new Date(),
      });
      return toConsentRecord(row);
    },
    async revokeConsentAndTokens(clientId, userId) {
      const revokedAt = new Date();
      await mcpOauthRepo.revokeConsentsForClientAndUser(
        clientId,
        userId,
        revokedAt,
      );
      await mcpOauthRepo.revokeRefreshTokensForClientAndUser(
        clientId,
        userId,
        revokedAt,
      );
    },
    async updateConsentScope(consentId, userId, scope) {
      const row = await mcpOauthRepo.updateActiveConsentScope(
        consentId,
        userId,
        scope,
      );
      return row ? toConsentRecord(row) : null;
    },
    async listActiveConsentsForUser(userId) {
      const rows = await mcpOauthRepo.listActiveConsentsForUser(userId);
      return rows as ConsentWithClientInfo[];
    },
  };
}
