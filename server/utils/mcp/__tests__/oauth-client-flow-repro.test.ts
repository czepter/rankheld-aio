// Regression: an MCP client (Claude connectors) that registers via DCR WITHOUT
// an explicit `scope` must still reach the consent screen when it later requests
// the advertised `scopes_supported` set at /authorize.
//
// Before the fix, DCR without scope registered only `rankheld:project:read`, so
// the authorize step threw `invalid_scope` (HTTP 400) and never redirected to
// /oauth-consent — "connected, but no allow screen" on every client. The fix
// registers the full supported set when scope is omitted; the consent screen
// stays the real grant gate. Proven end-to-end in .tmp/mcp-e2e.sh.
import { describe, expect, it } from "vitest";

import {
  createMemoryMcpOAuthStore,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { ALL_OAUTH_SCOPES, MCP_SCOPES } from "#server/utils/mcp/metadata";

const issuer = "https://aio.rankheld.de";
const resource = "https://aio.rankheld.de/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const tokenOptions = { issuer, audience: resource, secret };

const ADVERTISED_SCOPES = MCP_SCOPES.join(" ");
const redirectUri = "https://claude.ai/api/mcp/auth_callback";

function baseAuthorizeParams(clientId: string) {
  return {
    responseType: "code",
    clientId,
    redirectUri,
    codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    codeChallengeMethod: "S256",
    state: "xyz",
    resource,
  };
}

describe("MCP client OAuth authorize flow (scope regression)", () => {
  it("DCR without scope registers the full advertised scope set", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerMcpClient(
      { client_name: "Claude", redirect_uris: [redirectUri] },
      store,
    );
    // The registration carries every scope the server knows (user + operator);
    // which of them a token may actually carry is decided per resource at
    // /authorize, not here.
    expect(client.scope).toBe(ALL_OAUTH_SCOPES.join(" "));
  });

  it("DCR without scope, then authorize with full advertised scopes, is accepted", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerMcpClient(
      { client_name: "Claude", redirect_uris: [redirectUri] },
      store,
    );

    const validated = await validateAuthorizationRequest(
      { ...baseAuthorizeParams(client.client_id), scope: ADVERTISED_SCOPES },
      store,
      tokenOptions,
    );

    // Reaching a validated request (no throw) is what lets authorize.get.ts
    // redirect to /oauth-consent instead of returning a 400.
    expect(validated.scope).toBe(ADVERTISED_SCOPES);
    expect(validated.clientId).toBe(client.client_id);
  });

  it("still rejects a scope the client did not register (explicit narrow DCR)", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerMcpClient(
      {
        client_name: "Narrow",
        redirect_uris: [redirectUri],
        scope: "rankheld:project:read",
      },
      store,
    );

    await expect(
      validateAuthorizationRequest(
        { ...baseAuthorizeParams(client.client_id), scope: ADVERTISED_SCOPES },
        store,
        tokenOptions,
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_scope" });
  });
});
