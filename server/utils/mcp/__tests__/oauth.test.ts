import { describe, expect, it } from "vitest";

import {
  createMemoryMcpOAuthStore,
  editableConsentScopes,
  issueAuthorizationCode,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const tokenOptions = { issuer, audience: resource, secret };

async function registeredClient(
  store: ReturnType<typeof createMemoryMcpOAuthStore>,
) {
  return registerMcpClient(
    {
      client_name: "Codex",
      redirect_uris: ["http://localhost:5555/callback"],
      scope: "rankheld:project:read offline_access",
    },
    store,
    "Codex Verified",
  );
}

describe("validateAuthorizationRequest", () => {
  it("accepts a well-formed request for a registered client", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const result = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        scope: "rankheld:project:read",
        resource,
      },
      store,
      tokenOptions,
    );

    expect(result.clientId).toBe(client.client_id);
    expect(result.scope).toBe("rankheld:project:read");
    expect(result.forceConsent).toBe(false);
    expect(result.client.verifiedOrigin).toBe("Codex Verified");
  });

  it("sets forceConsent when prompt=consent is present", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const result = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        resource,
        prompt: "consent",
      },
      store,
      tokenOptions,
    );

    expect(result.forceConsent).toBe(true);
  });

  it("rejects a scope the client did not register", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    await expect(
      validateAuthorizationRequest(
        {
          responseType: "code",
          clientId: client.client_id,
          redirectUri: "http://localhost:5555/callback",
          codeChallenge: "abc",
          codeChallengeMethod: "S256",
          scope: "rankheld:annotation:write",
          resource,
        },
        store,
        tokenOptions,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_scope" });
  });

  it("rejects an unknown client", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      validateAuthorizationRequest(
        {
          responseType: "code",
          clientId: "does-not-exist",
          redirectUri: "http://localhost:5555/callback",
          codeChallenge: "abc",
          codeChallengeMethod: "S256",
          resource,
        },
        store,
        tokenOptions,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_client" });
  });
});

describe("issueAuthorizationCode", () => {
  it("creates a redeemable authorization code bound to the given consent", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const code = await issueAuthorizationCode(
      {
        userId: "user_1",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        resource,
        scope: "rankheld:project:read",
        consentId: 42,
      },
      store,
    );

    expect(typeof code).toBe("string");
    expect(code.length).toBeGreaterThan(10);
  });
});

describe("consent store methods (memory store)", () => {
  it("returns null when no active consent exists", async () => {
    const store = createMemoryMcpOAuthStore();
    expect(
      await store.findActiveConsent("client_1", "user_1", resource),
    ).toBeNull();
  });

  it("createConsent revokes any prior active row before inserting a fresh one", async () => {
    const store = createMemoryMcpOAuthStore();
    const first = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    const second = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read offline_access",
    });

    expect(second.id).not.toBe(first.id);
    const active = await store.findActiveConsent(
      "client_1",
      "user_1",
      resource,
    );
    expect(active?.id).toBe(second.id);
    expect(active?.scope).toBe("rankheld:project:read offline_access");
  });

  it("revokeConsentAndTokens revokes the consent and every refresh token for that client+user", async () => {
    const store = createMemoryMcpOAuthStore();
    await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    await store.createRefreshToken({
      tokenHash: "hash_1",
      familyId: "family_1",
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
      expiresAt: new Date(Date.now() + 1000),
    });

    await store.revokeConsentAndTokens("client_1", "user_1");

    expect(
      await store.findActiveConsent("client_1", "user_1", resource),
    ).toBeNull();
    const token = await store.findRefreshTokenByHash("hash_1");
    expect(token?.revokedAt).toBeTruthy();
  });

  it("listActiveConsentsForUser returns only that user's active grants with client display info", async () => {
    const store = createMemoryMcpOAuthStore();
    // Use store.createClient directly (not registerMcpClient) for full
    // control over the clientId used in the consent row below.
    await store.createClient({
      clientId: "client_known",
      clientSecretHash: null,
      clientName: "Claude",
      verifiedOrigin: "Claude",
      redirectUris: ["https://claude.ai/callback"],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scope: "rankheld:project:read",
      tokenEndpointAuthMethod: "none",
      createdByUserId: null,
    });
    await store.createConsent({
      clientId: "client_known",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    await store.createConsent({
      clientId: "client_known",
      userId: "user_2",
      resource,
      scope: "rankheld:project:read",
    });

    const list = await store.listActiveConsentsForUser("user_1");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      clientId: "client_known",
      clientName: "Claude",
      verifiedOrigin: "Claude",
    });
  });
});

describe("editableConsentScopes", () => {
  it("offers every user scope, whatever the client registered, without offline_access", () => {
    expect(editableConsentScopes(resource, tokenOptions)).toEqual([
      "rankheld:project:read",
      "rankheld:analysis:read",
      "rankheld:analytics:read",
      "rankheld:annotation:write",
      "rankheld:context:write",
      "rankheld:keyword:write",
      "rankheld:indexing:write",
    ]);
  });

  it("offers the operator scope only on the admin resource", () => {
    const adminResource = "https://rankheld.example.com/api/admin/mcp";
    expect(
      editableConsentScopes(adminResource, {
        ...tokenOptions,
        adminAudience: adminResource,
      }),
    ).toEqual(["rankheld:admin"]);
  });
});

describe("updateConsentScope (memory store)", () => {
  async function seeded() {
    const store = createMemoryMcpOAuthStore();
    const consent = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read offline_access",
    });
    for (const [tokenHash, extra] of [
      ["live", {}],
      ["spent", { rotatedAt: new Date() }],
      ["revoked", { revokedAt: new Date() }],
    ] as const) {
      await store.createRefreshToken({
        tokenHash,
        familyId: "family_1",
        clientId: "client_1",
        userId: "user_1",
        resource,
        scope: "rankheld:project:read offline_access",
        expiresAt: new Date(Date.now() + 1000),
        ...extra,
      });
    }
    return { store, consent };
  }

  it("replaces the consent scope and moves only live refresh tokens to it", async () => {
    const { store, consent } = await seeded();
    const scope = "rankheld:project:read rankheld:keyword:write offline_access";

    const updated = await store.updateConsentScope(consent.id, "user_1", scope);

    expect(updated?.scope).toBe(scope);
    expect(
      (await store.findActiveConsent("client_1", "user_1", resource))?.scope,
    ).toBe(scope);
    expect((await store.findRefreshTokenByHash("live"))?.scope).toBe(scope);
    expect((await store.findRefreshTokenByHash("spent"))?.scope).not.toBe(
      scope,
    );
    expect((await store.findRefreshTokenByHash("revoked"))?.scope).not.toBe(
      scope,
    );
  });

  it("refuses another user's consent and a revoked one", async () => {
    const { store, consent } = await seeded();

    expect(
      await store.updateConsentScope(consent.id, "user_2", "rankheld:x"),
    ).toBeNull();

    await store.revokeConsentAndTokens("client_1", "user_1");
    expect(
      await store.updateConsentScope(
        consent.id,
        "user_1",
        "rankheld:project:read",
      ),
    ).toBeNull();
  });
});
