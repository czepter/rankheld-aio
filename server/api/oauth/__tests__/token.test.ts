import { describe, expect, it } from "vitest";

import {
  createMemoryMcpOAuthStore,
  exchangeAuthorizationCode,
  refreshMcpAccessToken,
} from "#server/utils/mcp/oauth";
import { hashToken } from "#server/utils/mcp/crypto";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";

async function seededStore() {
  const store = createMemoryMcpOAuthStore();
  await store.createClient({
    clientId: "client_1",
    clientSecretHash: null,
    clientName: "Codex",
    redirectUris: ["http://localhost:5555/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: "rankheld:project:read offline_access",
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
  });
  await store.createConsent({
    clientId: "client_1",
    userId: "user_1",
    resource,
    scope: "rankheld:project:read offline_access",
  });
  await store.createAuthorizationCode({
    codeHash: hashToken("auth-code"),
    clientId: "client_1",
    userId: "user_1",
    redirectUri: "http://localhost:5555/callback",
    codeChallenge: hashToken("pkce-verifier"),
    codeChallengeMethod: "S256",
    resource,
    scope: "rankheld:project:read offline_access",
    consentId: null,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return store;
}

describe("MCP OAuth token flow", () => {
  it("exchanges an authorization code once", async () => {
    const store = await seededStore();

    const result = await exchangeAuthorizationCode(
      {
        code: "auth-code",
        clientId: "client_1",
        redirectUri: "http://localhost:5555/callback",
        codeVerifier: "pkce-verifier",
        resource,
      },
      store,
      { issuer, audience: resource, secret },
    );

    expect(result.token_type).toBe("Bearer");
    expect(result.access_token).toBeTruthy();
    expect(result.refresh_token).toBeTruthy();

    await expect(
      exchangeAuthorizationCode(
        {
          code: "auth-code",
          clientId: "client_1",
          redirectUri: "http://localhost:5555/callback",
          codeVerifier: "pkce-verifier",
          resource,
        },
        store,
        { issuer, audience: resource, secret },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("requires exact redirect URI match", async () => {
    const store = await seededStore();

    await expect(
      exchangeAuthorizationCode(
        {
          code: "auth-code",
          clientId: "client_1",
          redirectUri: "http://localhost:7777/callback",
          codeVerifier: "pkce-verifier",
          resource,
        },
        store,
        { issuer, audience: resource, secret },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("requires the requested resource to match the MCP audience", async () => {
    const store = await seededStore();

    await expect(
      exchangeAuthorizationCode(
        {
          code: "auth-code",
          clientId: "client_1",
          redirectUri: "http://localhost:5555/callback",
          codeVerifier: "pkce-verifier",
          resource: "https://rankheld.example.com/other",
        },
        store,
        { issuer, audience: resource, secret },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refreshes without a resource parameter (client reconnect)", async () => {
    const store = await seededStore();
    const first = await exchangeAuthorizationCode(
      {
        code: "auth-code",
        clientId: "client_1",
        redirectUri: "http://localhost:5555/callback",
        codeVerifier: "pkce-verifier",
        resource,
      },
      store,
      { issuer, audience: resource, secret },
    );

    // Claude and other MCP clients omit `resource` when refreshing; the token
    // is already resource-bound so this must still succeed.
    const refreshed = await refreshMcpAccessToken(
      { refreshToken: first.refresh_token!, clientId: "client_1" },
      store,
      { issuer, audience: resource, secret },
    );

    expect(refreshed.access_token).toBeTruthy();
    expect(refreshed.refresh_token).toBeTruthy();
  });

  it("signals invalid_grant for an unknown refresh token", async () => {
    const store = await seededStore();

    await expect(
      refreshMcpAccessToken(
        { refreshToken: "not-a-real-token", clientId: "client_1", resource },
        store,
        { issuer, audience: resource, secret },
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      oauthError: "invalid_grant",
    });
  });

  it("rotates refresh tokens", async () => {
    const store = await seededStore();
    const first = await exchangeAuthorizationCode(
      {
        code: "auth-code",
        clientId: "client_1",
        redirectUri: "http://localhost:5555/callback",
        codeVerifier: "pkce-verifier",
        resource,
      },
      store,
      { issuer, audience: resource, secret },
    );

    const second = await refreshMcpAccessToken(
      { refreshToken: first.refresh_token!, clientId: "client_1", resource },
      store,
      { issuer, audience: resource, secret },
    );

    expect(second.refresh_token).toBeTruthy();
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(
      await store.findRefreshTokenByHash(hashToken(first.refresh_token!)),
    ).toMatchObject({
      rotatedAt: expect.any(Date),
    });
  });

  it("revokes the refresh-token family on rotated-token reuse", async () => {
    const store = await seededStore();
    const first = await exchangeAuthorizationCode(
      {
        code: "auth-code",
        clientId: "client_1",
        redirectUri: "http://localhost:5555/callback",
        codeVerifier: "pkce-verifier",
        resource,
      },
      store,
      { issuer, audience: resource, secret },
    );
    await refreshMcpAccessToken(
      { refreshToken: first.refresh_token!, clientId: "client_1", resource },
      store,
      { issuer, audience: resource, secret },
    );

    await expect(
      refreshMcpAccessToken(
        { refreshToken: first.refresh_token!, clientId: "client_1", resource },
        store,
        { issuer, audience: resource, secret },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    const oldToken = await store.findRefreshTokenByHash(
      hashToken(first.refresh_token!),
    );
    expect(oldToken?.revokedAt).toEqual(expect.any(Date));
  });
});
