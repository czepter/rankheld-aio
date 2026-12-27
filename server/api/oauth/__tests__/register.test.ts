import { afterEach, describe, expect, it, vi } from "vitest";

import { matchKnownOrigin } from "#server/utils/mcp/known-clients";
import {
  createMemoryMcpOAuthStore,
  registerMcpClient,
} from "#server/utils/mcp/oauth";

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => createMemoryMcpOAuthStore(),
}));

describe("MCP OAuth dynamic client registration", () => {
  it("accepts HTTPS redirect URIs and localhost callback URIs", async () => {
    const store = createMemoryMcpOAuthStore();

    const client = await registerMcpClient(
      {
        client_name: "Claude Code",
        redirect_uris: [
          "https://client.example.com/callback",
          "http://localhost:8080/callback",
        ],
        scope: "rankheld:project:read offline_access",
      },
      store,
    );

    expect(client.client_id).toMatch(/^mcp_/);
    expect(client.redirect_uris).toEqual([
      "https://client.example.com/callback",
      "http://localhost:8080/callback",
    ]);
    expect(client.token_endpoint_auth_method).toBe("none");
    expect(await store.findClient(client.client_id)).toMatchObject({
      clientName: "Claude Code",
      clientSecretHash: null,
    });
  });

  it("rejects wildcard redirect URIs", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      registerMcpClient(
        {
          client_name: "Bad Client",
          redirect_uris: ["https://*.example.com/callback"],
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects dynamic confidential-client registration", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      registerMcpClient(
        {
          client_name: "ChatGPT",
          redirect_uris: ["https://chatgpt.com/connector/oauth/callback"],
          token_endpoint_auth_method: "client_secret_post",
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("keeps confidential clients seedable outside dynamic registration", async () => {
    const store = createMemoryMcpOAuthStore();
    await store.createClient({
      clientId: "rankheld-claude-code",
      clientSecretHash: "sha256:secret",
      clientName: "Claude Code",
      redirectUris: ["http://localhost:8080/callback"],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scope: "rankheld:project:read",
      tokenEndpointAuthMethod: "client_secret_post",
      createdByUserId: "admin",
    });

    await expect(
      store.findClient("rankheld-claude-code"),
    ).resolves.toMatchObject({
      clientSecretHash: "sha256:secret",
      tokenEndpointAuthMethod: "client_secret_post",
    });
  });

  it("stores a verified origin when passed through", async () => {
    const store = createMemoryMcpOAuthStore();

    const client = await registerMcpClient(
      {
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        scope: "rankheld:project:read",
      },
      store,
      "Claude",
    );

    const stored = await store.findClient(client.client_id);
    expect(stored?.verifiedOrigin).toBe("Claude");
  });

  it("defaults verified origin to null when not passed", async () => {
    const store = createMemoryMcpOAuthStore();

    const client = await registerMcpClient(
      {
        client_name: "Unknown Client",
        redirect_uris: ["http://localhost:5555/callback"],
      },
      store,
    );

    const stored = await store.findClient(client.client_id);
    expect(stored?.verifiedOrigin).toBeNull();
  });

  // Mirrors register.post.ts: header match AND redirect binding decide the badge.
  async function registerVia(origin: string, redirectUris: string[]) {
    const store = createMemoryMcpOAuthStore();
    const body = { client_name: "Claude", redirect_uris: redirectUris };
    const client = await registerMcpClient(
      body,
      store,
      matchKnownOrigin(origin, body.redirect_uris),
    );
    return (await store.findClient(client.client_id))?.verifiedOrigin;
  }

  it("does not badge a forged Claude Origin with an attacker redirect", async () => {
    expect(
      await registerVia("https://claude.ai", ["https://attacker.example/cb"]),
    ).toBeNull();
  });

  it("badges Claude when Origin and redirect both belong to Claude", async () => {
    expect(
      await registerVia("https://claude.ai", [
        "https://claude.ai/api/mcp/auth_callback",
      ]),
    ).toBe("Claude");
  });

  it("rejects empty or undefined body with 400 invalid_request", async () => {
    const store = createMemoryMcpOAuthStore();

    for (const empty of [undefined, null, {}]) {
      await expect(registerMcpClient(empty, store)).rejects.toMatchObject({
        statusCode: 400,
        oauthError: "invalid_request",
      });
    }
  });
});

describe("POST /api/oauth/register empty body handling", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("returns 400 invalid_request instead of 500 when request body is empty", async () => {
    let responseStatus: number | undefined;
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("readBody", async () => undefined);
    vi.stubGlobal("getHeader", () => undefined);
    vi.stubGlobal("setResponseStatus", (_event: unknown, status: number) => {
      responseStatus = status;
    });

    const endpoint = await import("../register.post");
    const result = await endpoint.default({} as never);

    expect(responseStatus).toBe(400);
    expect(result).toEqual({
      error: "invalid_request",
      error_description: "redirect_uris is required",
    });
  });
});
