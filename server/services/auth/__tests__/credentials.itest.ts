import { eq } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import {
  mcpApiKeys,
  mcpOauthAuthorizationCodes,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
} from "#server/db/schema.postgres";
import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";
import { revokeUserMcpCredentials } from "#server/services/auth/credentials";
import { createApiKey } from "#server/services/mcp/api-keys";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2027-01-01T12:00:00.000Z");
const LATER = new Date("2027-02-01T12:00:00.000Z");
const RESOURCE = "https://rankheld.example.com/api/mcp";
const SCOPE = "rankheld:project:read offline_access";

async function seedCredentials(userId: string) {
  const clientId = `client-${userId}`;
  await mcpOauthRepo.insertClient({
    clientId,
    clientName: clientId,
    redirectUris: ["http://localhost:5555/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: SCOPE,
    tokenEndpointAuthMethod: "none",
  });
  const consent = await mcpOauthRepo.insertConsent({
    clientId,
    userId,
    resource: RESOURCE,
    scope: SCOPE,
    createdAt: NOW,
  });
  await mcpOauthRepo.insertAuthorizationCode({
    codeHash: `code-${userId}`,
    clientId,
    userId,
    redirectUri: "http://localhost:5555/callback",
    codeChallenge: "challenge",
    codeChallengeMethod: "S256",
    resource: RESOURCE,
    scope: SCOPE,
    consentId: consent.id,
    expiresAt: LATER,
  });
  await mcpOauthRepo.insertRefreshToken({
    tokenHash: `refresh-${userId}`,
    familyId: `family-${userId}`,
    clientId,
    userId,
    resource: RESOURCE,
    scope: SCOPE,
    expiresAt: LATER,
  });
  await createApiKey(
    userId,
    { name: "Script", scopes: ["rankheld:project:read"], projects: "all" },
    NOW,
  );
}

async function liveCredentials(userId: string) {
  const [consents, codes, tokens, keys] = await Promise.all([
    db
      .select()
      .from(mcpOauthConsents)
      .where(eq(mcpOauthConsents.userId, userId)),
    db
      .select()
      .from(mcpOauthAuthorizationCodes)
      .where(eq(mcpOauthAuthorizationCodes.userId, userId)),
    db
      .select()
      .from(mcpOauthRefreshTokens)
      .where(eq(mcpOauthRefreshTokens.userId, userId)),
    db.select().from(mcpApiKeys).where(eq(mcpApiKeys.userId, userId)),
  ]);
  return {
    consents: consents.filter((row) => !row.revokedAt).length,
    codes: codes.filter((row) => !row.usedAt).length,
    tokens: tokens.filter((row) => !row.revokedAt).length,
    keys: keys.filter((row) => !row.revokedAt).length,
  };
}

describeIntegration("revoking a user's MCP credentials", () => {
  let userId: string;
  let otherId: string;

  beforeEach(async () => {
    await withCleanDb(async () => {
      userId = (await makeUser({ id: "revoke-user" })).id;
      otherId = (await makeUser({ id: "revoke-other" })).id;
      await seedCredentials(userId);
      await seedCredentials(otherId);
    });
  });

  it("ends consents, open codes, refresh tokens and API keys of that user only", async () => {
    await revokeUserMcpCredentials(userId, NOW);

    expect(await liveCredentials(userId)).toEqual({
      consents: 0,
      codes: 0,
      tokens: 0,
      keys: 0,
    });
    expect(await liveCredentials(otherId)).toEqual({
      consents: 1,
      codes: 1,
      tokens: 1,
      keys: 1,
    });
  });
});
