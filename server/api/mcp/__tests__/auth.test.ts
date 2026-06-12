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
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("returns token identity for valid access tokens", async () => {
    const store = await storeWithClient();
    const token = await signMcpAccessToken(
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

    await expect(
      requireMcpBearerAuth(
        `Bearer ${token}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
      ),
    ).resolves.toMatchObject({
      userId: "user_1",
      clientId: "client_1",
      scopes: ["rankheld:project:read"],
      tokenId: "token_1",
    });
  });
});
