import { describe, expect, it } from "vitest";

import { createMemoryMcpOAuthStore } from "#server/utils/mcp/oauth";
import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { signMcpAccessToken } from "#server/utils/mcp/token";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";

async function storeWithClient() {
  const store = createMemoryMcpOAuthStore();
  await store.createClient({
    clientId: "client_1",
    clientSecretHash: null,
    clientName: "Codex",
    redirectUris: ["http://localhost:5555/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope: "rankheld:project:read",
    tokenEndpointAuthMethod: "none",
    createdByUserId: null,
  });
  return store;
}

describe("MCP bearer auth", () => {
  it("rejects missing bearer tokens with WWW-Authenticate metadata", async () => {
    const store = await storeWithClient();

    await expect(
      requireMcpBearerAuth(
        undefined,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).rejects.toMatchObject({
      statusCode: 401,
      headers: {
        "WWW-Authenticate":
          'Bearer resource_metadata="https://rankheld.example.com/.well-known/oauth-protected-resource"',
      },
    });
  });

  it("rejects invalid access tokens", async () => {
    const store = await storeWithClient();

    await expect(
      requireMcpBearerAuth(
        "Bearer invalid-token",
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  async function validToken() {
    return signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience: resource,
        scopes: ["rankheld:project:read"],
        clientId: "client_1",
        tokenId: "token_1",
        expiresInSeconds: 60,
      },
      secret,
    );
  }

  async function grantConsent(
    store: Awaited<ReturnType<typeof storeWithClient>>,
  ) {
    await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
  }

  it("rejects a token whose consent was revoked", async () => {
    const store = await storeWithClient();
    await grantConsent(store);
    await store.revokeConsentAndTokens("client_1", "user_1");

    await expect(
      requireMcpBearerAuth(
        `Bearer ${await validToken()}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects a token whose user is banned or gone", async () => {
    const store = await storeWithClient();
    await grantConsent(store);

    await expect(
      requireMcpBearerAuth(
        `Bearer ${await validToken()}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => false,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("returns token identity for valid access tokens", async () => {
    const store = await storeWithClient();
    await grantConsent(store);
    const token = await validToken();

    await expect(
      requireMcpBearerAuth(
        `Bearer ${token}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).resolves.toMatchObject({
      userId: "user_1",
      clientId: "client_1",
      scopes: ["rankheld:project:read"],
      tokenId: "token_1",
    });
  });

  it("follows the current consent, narrower or wider than the token", async () => {
    const store = await storeWithClient();
    const consent = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:analysis:read",
    });
    const authenticate = async () =>
      requireMcpBearerAuth(
        `Bearer ${await validToken()}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      );

    await expect(authenticate()).resolves.toMatchObject({
      scopes: ["rankheld:analysis:read"],
    });

    await store.updateConsentScope(
      consent.id,
      "user_1",
      "rankheld:project:read rankheld:keyword:write offline_access",
    );
    await expect(authenticate()).resolves.toMatchObject({
      scopes: [
        "rankheld:project:read",
        "rankheld:keyword:write",
        "offline_access",
      ],
    });
  });

  it("never lets an operator scope in a consent reach a user token", async () => {
    const store = await storeWithClient();
    await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read rankheld:admin",
    });

    await expect(
      requireMcpBearerAuth(
        `Bearer ${await validToken()}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).resolves.toMatchObject({ scopes: ["rankheld:project:read"] });
  });
});
