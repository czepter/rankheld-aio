import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryMcpOAuthStore } from "#server/utils/mcp/oauth";
import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { signMcpAccessToken } from "#server/utils/mcp/token";

const { loggerErrorMock } = vi.hoisted(() => ({
  loggerErrorMock: vi.fn(),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: loggerErrorMock,
  }),
}));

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
  beforeEach(() => {
    loggerErrorMock.mockClear();
  });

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

  it("rejects expired access tokens with 401 invalid_token", async () => {
    const store = await storeWithClient();
    await grantConsent(store);
    const expired = await signMcpAccessToken(
      {
        issuer,
        subject: "user_1",
        audience: resource,
        scopes: ["rankheld:project:read"],
        clientId: "client_1",
        tokenId: "token_expired",
        expiresInSeconds: -10,
      },
      secret,
    );

    await expect(
      requireMcpBearerAuth(
        `Bearer ${expired}`,
        store,
        { issuer, audience: resource, secret },
        "https://rankheld.example.com/.well-known/oauth-protected-resource",
        async () => true,
      ),
    ).rejects.toMatchObject({
      statusCode: 401,
      headers: {
        "WWW-Authenticate": expect.stringContaining('error="invalid_token"'),
      },
    });
  });

  it("returns 5xx and logs when the DB fails during client lookup (not 401)", async () => {
    const store = await storeWithClient();
    const dbError = new Error("connect ECONNREFUSED 10.0.0.2:5432");
    store.findClient = async () => {
      throw dbError;
    };

    const rejection = await requireMcpBearerAuth(
      `Bearer ${await validToken()}`,
      store,
      { issuer, audience: resource, secret },
      "https://rankheld.example.com/.well-known/oauth-protected-resource",
      async () => true,
    ).catch((err: unknown) => err);

    expect(rejection).toMatchObject({ statusCode: 503 });
    expect((rejection as { headers?: unknown }).headers).toBeUndefined();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      { err: dbError },
      expect.any(String),
    );
  });

  it("returns 5xx and logs when the DB fails during consent lookup (not 401)", async () => {
    const store = await storeWithClient();
    const dbError = new Error("connection terminated unexpectedly");
    store.findActiveConsent = async () => {
      throw dbError;
    };

    const rejection = await requireMcpBearerAuth(
      `Bearer ${await validToken()}`,
      store,
      { issuer, audience: resource, secret },
      "https://rankheld.example.com/.well-known/oauth-protected-resource",
      async () => true,
    ).catch((err: unknown) => err);

    expect(rejection).toMatchObject({ statusCode: 503 });
    expect((rejection as { headers?: unknown }).headers).toBeUndefined();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      { err: dbError },
      expect.any(String),
    );
  });

  it("returns 5xx and logs when the DB fails during user status check (not 401)", async () => {
    const store = await storeWithClient();
    await grantConsent(store);
    const dbError = new Error("remaining connection slots are reserved");

    const rejection = await requireMcpBearerAuth(
      `Bearer ${await validToken()}`,
      store,
      { issuer, audience: resource, secret },
      "https://rankheld.example.com/.well-known/oauth-protected-resource",
      async () => {
        throw dbError;
      },
    ).catch((err: unknown) => err);

    expect(rejection).toMatchObject({ statusCode: 503 });
    expect((rejection as { headers?: unknown }).headers).toBeUndefined();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      { err: dbError },
      expect.any(String),
    );
  });

  it("returns 5xx and logs when API key authentication hits a DB outage", async () => {
    const store = await storeWithClient();
    const dbError = new Error("ECONNREFUSED postgres:5432");

    const rejection = await requireMcpBearerAuth(
      "Bearer rh_testkey1234567890",
      store,
      { issuer, audience: resource, secret },
      "https://rankheld.example.com/.well-known/oauth-protected-resource",
      async () => true,
      async () => {
        throw dbError;
      },
    ).catch((err: unknown) => err);

    expect(rejection).toMatchObject({ statusCode: 503 });
    expect((rejection as { headers?: unknown }).headers).toBeUndefined();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      { err: dbError },
      expect.any(String),
    );
  });
});
