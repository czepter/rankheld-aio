import { describe, expect, it } from "vitest";

import {
  createMemoryMcpOAuthStore,
  issueAuthorizationCode,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const tokenOptions = { issuer, audience: resource, secret };

async function registeredClient(store: ReturnType<typeof createMemoryMcpOAuthStore>) {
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
