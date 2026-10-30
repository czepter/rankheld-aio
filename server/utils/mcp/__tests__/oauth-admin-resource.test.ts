import { describe, expect, it } from "vitest";

import {
  buildAuthorizationErrorRedirect,
  createMemoryMcpOAuthStore,
  exchangeAuthorizationCode,
  issueAuthorizationCode,
  refreshMcpAccessToken,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { hashToken } from "#server/utils/mcp/crypto";
import { verifyMcpAccessToken } from "#server/utils/mcp/token";

const issuer = "https://aio.example.com";
const userResource = `${issuer}/api/mcp`;
const adminResource = `${issuer}/api/admin/mcp`;
const secret = "test-secret-with-at-least-32-characters";
const issuerOptions = {
  issuer,
  audience: userResource,
  adminAudience: adminResource,
  secret,
};
const redirectUri = "https://claude.ai/api/mcp/auth_callback";

async function dcrClient(store: ReturnType<typeof createMemoryMcpOAuthStore>) {
  // Like the Claude connector: no `scope` at registration.
  return registerMcpClient(
    { client_name: "Claude", redirect_uris: [redirectUri] },
    store,
  );
}

function pkcePair() {
  const verifier = "v".repeat(48);
  return { verifier, challenge: hashToken(verifier) };
}

function params(clientId: string, extra: Record<string, string> = {}) {
  return {
    responseType: "code",
    clientId,
    redirectUri,
    codeChallenge: "challenge",
    codeChallengeMethod: "S256",
    state: "xyz",
    ...extra,
  };
}

describe("admin MCP as an OAuth resource", () => {
  it("accepts an authorization request for the admin resource and flags it as admin-only", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    const validated = await validateAuthorizationRequest(
      params(client.client_id, {
        resource: adminResource,
        scope: "rankheld:admin offline_access",
      }),
      store,
      issuerOptions,
    );

    expect(validated.requiresAdmin).toBe(true);
    expect(validated.resource).toBe(adminResource);
    expect(validated.scope).toBe("rankheld:admin offline_access");
  });

  it("defaults an omitted scope to the admin scopes only (no user scopes) on the admin resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    const validated = await validateAuthorizationRequest(
      params(client.client_id, { resource: adminResource }),
      store,
      issuerOptions,
    );

    expect(validated.scope.split(" ").sort()).toEqual([
      "offline_access",
      "rankheld:admin",
    ]);
  });

  it("defaults an omitted scope to the user scopes only (no operator scope) on the user resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    const validated = await validateAuthorizationRequest(
      params(client.client_id, { resource: userResource }),
      store,
      issuerOptions,
    );

    expect(validated.requiresAdmin).toBe(false);
    expect(validated.scope).not.toContain("rankheld:admin");
    expect(validated.scope).toContain("rankheld:project:read");
  });

  it("rejects the operator scope on the user resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    await expect(
      validateAuthorizationRequest(
        params(client.client_id, {
          resource: userResource,
          scope: "rankheld:project:read rankheld:admin",
        }),
        store,
        issuerOptions,
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_scope" });
  });

  it("rejects user scopes on the admin resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    await expect(
      validateAuthorizationRequest(
        params(client.client_id, {
          resource: adminResource,
          scope: "rankheld:admin rankheld:project:read",
        }),
        store,
        issuerOptions,
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_scope" });
  });

  it("rejects the admin resource when the server does not expose it", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);

    await expect(
      validateAuthorizationRequest(
        params(client.client_id, { resource: adminResource }),
        store,
        { issuer, audience: userResource, secret },
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_request" });
  });

  it("does not let a client registered before the operator scope existed reach the admin resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const legacy = await registerMcpClient(
      {
        client_name: "Legacy",
        redirect_uris: [redirectUri],
        scope: "rankheld:project:read offline_access",
      },
      store,
    );

    await expect(
      validateAuthorizationRequest(
        params(legacy.client_id, { resource: adminResource }),
        store,
        issuerOptions,
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_scope" });
  });

  it("mints a token whose audience is the admin resource, and refreshes it on the same resource", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);
    const { verifier, challenge } = pkcePair();
    await store.createConsent({
      clientId: client.client_id,
      userId: "admin_1",
      resource: adminResource,
      scope: "rankheld:admin offline_access",
    });

    const code = await issueAuthorizationCode(
      {
        userId: "admin_1",
        clientId: client.client_id,
        redirectUri,
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        resource: adminResource,
        scope: "rankheld:admin offline_access",
        consentId: 1,
      },
      store,
    );

    const tokens = await exchangeAuthorizationCode(
      {
        code,
        clientId: client.client_id,
        redirectUri,
        codeVerifier: verifier,
        resource: adminResource,
      },
      store,
      issuerOptions,
    );

    const claims = await verifyMcpAccessToken(tokens.access_token, {
      issuer,
      audience: adminResource,
      secret,
    });
    expect(claims.sub).toBe("admin_1");
    expect(claims.scope).toBe("rankheld:admin offline_access");
    // The same token must not verify against the user MCP audience.
    await expect(
      verifyMcpAccessToken(tokens.access_token, {
        issuer,
        audience: userResource,
        secret,
      }),
    ).rejects.toThrow();

    const refreshed = await refreshMcpAccessToken(
      {
        refreshToken: tokens.refresh_token!,
        clientId: client.client_id,
      },
      store,
      issuerOptions,
    );
    const refreshedClaims = await verifyMcpAccessToken(refreshed.access_token, {
      issuer,
      audience: adminResource,
      secret,
    });
    expect(refreshedClaims.scope).toBe("rankheld:admin offline_access");
  });

  it("refuses to sign an operator-scoped token for the user resource even if a code was forged", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await dcrClient(store);
    const { verifier, challenge } = pkcePair();

    const code = await issueAuthorizationCode(
      {
        userId: "user_1",
        clientId: client.client_id,
        redirectUri,
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        resource: userResource,
        scope: "rankheld:admin",
        consentId: 1,
      },
      store,
    );

    await expect(
      exchangeAuthorizationCode(
        {
          code,
          clientId: client.client_id,
          redirectUri,
          codeVerifier: verifier,
          resource: userResource,
        },
        store,
        issuerOptions,
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_scope" });
  });
});

describe("buildAuthorizationErrorRedirect", () => {
  it("carries error, description and state on the validated redirect uri", () => {
    const url = buildAuthorizationErrorRedirect(
      { redirectUri, state: "xyz" },
      "access_denied",
      "Administrator access is required",
    );

    expect(url.origin + url.pathname).toBe(redirectUri);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("error_description")).toBe(
      "Administrator access is required",
    );
    expect(url.searchParams.get("state")).toBe("xyz");
  });

  it("omits state when the client sent none", () => {
    const url = buildAuthorizationErrorRedirect(
      { redirectUri, state: undefined },
      "access_denied",
    );
    expect(url.searchParams.has("state")).toBe(false);
    expect(url.searchParams.has("error_description")).toBe(false);
  });
});
