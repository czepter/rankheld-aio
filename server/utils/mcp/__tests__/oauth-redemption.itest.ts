import { eq } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import {
  mcpOauthAuthorizationCodes,
  mcpOauthRefreshTokens,
} from "#server/db/schema.postgres";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { hashToken } from "#server/utils/mcp/crypto";
import {
  exchangeAuthorizationCode,
  issueAuthorizationCode,
  refreshMcpAccessToken,
  registerMcpClient,
} from "#server/utils/mcp/oauth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const tokenOptions = { issuer, audience: resource, secret };
const redirectUri = "http://localhost:5555/callback";

describeIntegration("MCP OAuth atomic redemption (RANKH-180)", () => {
  let userId: string;
  let clientId: string;
  let consentId: number;
  const store = createPostgresMcpOAuthStore();

  beforeEach(async () => {
    await withCleanDb(async () => {
      userId = (await makeUser({ id: "oauth-race-user" })).id;
      const client = await registerMcpClient(
        {
          client_name: "Race Test Client",
          redirect_uris: [redirectUri],
          scope: "rankheld:project:read offline_access",
        },
        store,
      );
      clientId = client.client_id;
      const consent = await store.createConsent({
        clientId,
        userId,
        resource,
        scope: "rankheld:project:read offline_access",
      });
      consentId = consent.id;
    });
  });

  async function issueCode(codeVerifier: string) {
    return issueAuthorizationCode(
      {
        userId,
        clientId,
        redirectUri,
        codeChallenge: hashToken(codeVerifier),
        codeChallengeMethod: "S256",
        resource,
        scope: "rankheld:project:read offline_access",
        consentId,
      },
      store,
    );
  }

  it("allows exactly one of two concurrent authorization code redemptions to succeed", async () => {
    const codeVerifier = "pkce-verifier-concurrent-code";
    const code = await issueCode(codeVerifier);

    const request = {
      code,
      clientId,
      redirectUri,
      codeVerifier,
      resource,
    };

    const results = await Promise.allSettled([
      exchangeAuthorizationCode(request, store, tokenOptions),
      exchangeAuthorizationCode(request, store, tokenOptions),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0]!.value.access_token).toBeTruthy();
    expect(fulfilled[0]!.value.refresh_token).toBeTruthy();
    expect(rejected[0]!.reason).toMatchObject({
      statusCode: 400,
      oauthError: "invalid_grant",
    });

    const codeRows = await db
      .select()
      .from(mcpOauthAuthorizationCodes)
      .where(eq(mcpOauthAuthorizationCodes.codeHash, hashToken(code)));
    expect(codeRows).toHaveLength(1);
    expect(codeRows[0]!.usedAt).toBeInstanceOf(Date);
  });

  it("allows at most one concurrent refresh token redemption and revokes the entire family including the newly minted token", async () => {
    const codeVerifier = "pkce-verifier-concurrent-refresh";
    const code = await issueCode(codeVerifier);

    const initial = await exchangeAuthorizationCode(
      {
        code,
        clientId,
        redirectUri,
        codeVerifier,
        resource,
      },
      store,
      tokenOptions,
    );
    const firstRefreshToken = initial.refresh_token!;
    const firstRow = await store.findRefreshTokenByHash(
      hashToken(firstRefreshToken),
    );
    expect(firstRow).not.toBeNull();
    const familyId = firstRow!.familyId;

    const results = await Promise.allSettled([
      refreshMcpAccessToken(
        { refreshToken: firstRefreshToken, clientId, resource },
        store,
        tokenOptions,
      ),
      refreshMcpAccessToken(
        { refreshToken: firstRefreshToken, clientId, resource },
        store,
        tokenOptions,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBeLessThanOrEqual(1);
    expect(rejected.length).toBeGreaterThanOrEqual(1);
    for (const failure of rejected) {
      expect(failure.reason).toMatchObject({
        statusCode: 400,
        oauthError: "invalid_grant",
      });
    }

    const familyRows = await db
      .select()
      .from(mcpOauthRefreshTokens)
      .where(eq(mcpOauthRefreshTokens.familyId, familyId));

    // At least the original token (and the newly minted one if one succeeded)
    expect(familyRows.length).toBeGreaterThanOrEqual(1);
    for (const row of familyRows) {
      expect(row.revokedAt).toBeInstanceOf(Date);
    }

    // Any newly minted refresh token from the winning request must also be unusable
    if (fulfilled[0]?.value.refresh_token) {
      await expect(
        refreshMcpAccessToken(
          {
            refreshToken: fulfilled[0].value.refresh_token,
            clientId,
            resource,
          },
          store,
          tokenOptions,
        ),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: "invalid_grant",
      });
    }
  });

  it("keeps normal login and sequential token refresh working", async () => {
    const codeVerifier = "pkce-verifier-sequential";
    const code = await issueCode(codeVerifier);

    const first = await exchangeAuthorizationCode(
      {
        code,
        clientId,
        redirectUri,
        codeVerifier,
        resource,
      },
      store,
      tokenOptions,
    );
    expect(first.access_token).toBeTruthy();
    expect(first.refresh_token).toBeTruthy();

    const second = await refreshMcpAccessToken(
      { refreshToken: first.refresh_token!, clientId, resource },
      store,
      tokenOptions,
    );
    expect(second.access_token).toBeTruthy();
    expect(second.refresh_token).toBeTruthy();
    expect(second.refresh_token).not.toBe(first.refresh_token);

    const third = await refreshMcpAccessToken(
      { refreshToken: second.refresh_token!, clientId },
      store,
      tokenOptions,
    );
    expect(third.access_token).toBeTruthy();
    expect(third.refresh_token).toBeTruthy();
    expect(third.refresh_token).not.toBe(second.refresh_token);
  });
});
