import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { matchKnownOrigin } from "#server/utils/mcp/known-clients";
import {
  createMemoryMcpOAuthStore,
  exchangeAuthorizationCode,
  issueAuthorizationCode,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { rankheldListProjects } from "#server/utils/mcp/tools/projects";

const { sharedStore, rateLimitSpy } = vi.hoisted(() => ({
  sharedStore: {
    current: null as ReturnType<typeof createMemoryMcpOAuthStore> | null,
  },
  rateLimitSpy: vi.fn(async () => null as number | null),
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () =>
    sharedStore.current ?? createMemoryMcpOAuthStore(),
}));

vi.mock("#server/utils/mcp/oauth-register-rate-limit", () => ({
  oauthRegisterRetryAfterSeconds: rateLimitSpy,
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

  it("enforces field size and count limits on registration payload", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      registerMcpClient(
        {
          client_name: "A".repeat(129),
          redirect_uris: ["https://client.example.com/cb"],
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_request" });

    await expect(
      registerMcpClient(
        {
          client_name: "Too Many URIs",
          redirect_uris: Array.from(
            { length: 11 },
            (_, i) => `https://client.example.com/cb/${i}`,
          ),
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_request" });

    await expect(
      registerMcpClient(
        {
          client_name: "Long URI",
          redirect_uris: [`https://client.example.com/${"a".repeat(500)}`],
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_request" });

    await expect(
      registerMcpClient(
        {
          client_name: "Long Scope",
          redirect_uris: ["https://client.example.com/cb"],
          scope: "rankheld:project:read ".repeat(40),
        },
        store,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_request" });
  });
});

describe("POST /api/oauth/register route guards and MCP connection flow", () => {
  afterEach(() => {
    sharedStore.current = null;
    rateLimitSpy.mockReset();
    rateLimitSpy.mockResolvedValue(null);
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupRouteGlobals(options: {
    body?: unknown;
    headers?: Record<string, string>;
  }) {
    let responseStatus: number | undefined;
    const responseHeaders: Record<string, string | number> = {};
    const headers = Object.fromEntries(
      Object.entries(options.headers ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("readBody", async () => options.body);
    vi.stubGlobal("readRawBody", async () =>
      options.body === undefined ? undefined : JSON.stringify(options.body),
    );
    vi.stubGlobal(
      "getHeader",
      (_event: unknown, name: string) => headers[name.toLowerCase()],
    );
    vi.stubGlobal("setResponseStatus", (_event: unknown, status: number) => {
      responseStatus = status;
    });
    vi.stubGlobal(
      "setResponseHeader",
      (_event: unknown, name: string, value: string | number) => {
        responseHeaders[name.toLowerCase()] = value;
      },
    );
    const event = {
      context: { clientAddressResolved: true, clientAddress: "203.0.113.10" },
      node: { req: { headers, socket: { remoteAddress: "203.0.113.10" } } },
    };
    return {
      event,
      getStatus: () => responseStatus,
      responseHeaders,
    };
  }

  it("returns 400 invalid_request instead of 500 when request body is empty", async () => {
    const { event, getStatus } = setupRouteGlobals({ body: undefined });

    const endpoint = await import("../register.post");
    const result = await endpoint.default(event as never);

    expect(getStatus()).toBe(400);
    expect(result).toEqual({
      error: "invalid_request",
      error_description: "redirect_uris is required",
    });
  });

  it("rejects oversized registration payloads with 413", async () => {
    const hugeBody = {
      client_name: "Big",
      redirect_uris: ["https://client.example.com/cb"],
      extra: "x".repeat(20_000),
    };
    const { event, getStatus } = setupRouteGlobals({
      body: hugeBody,
      headers: { "content-length": String(JSON.stringify(hugeBody).length) },
    });

    const endpoint = await import("../register.post");
    const result = await endpoint.default(event as never);

    expect(getStatus()).toBe(413);
    expect(result).toMatchObject({ error: "invalid_request" });
  });

  it("rejects chunked registration payloads without Content-Length exceeding 16 KiB and destroys the stream", async () => {
    const { getStatus } = setupRouteGlobals({});
    // Do NOT allow readRawBody fallback to mask missing stream enforcement
    vi.stubGlobal("readRawBody", async () => {
      throw new Error("readRawBody must not be called for Node streams");
    });
    const stream = new PassThrough();
    const req = Object.assign(stream, {
      headers: { "transfer-encoding": "chunked" },
      socket: { remoteAddress: "203.0.113.10" },
    });
    const event = {
      context: { clientAddressResolved: true, clientAddress: "203.0.113.10" },
      node: { req },
    };

    const endpoint = await import("../register.post");
    const pending = endpoint.default(event as never);
    // Stream 20 KiB in 4 KiB chunks without any Content-Length header
    for (let i = 0; i < 5; i++) {
      if (!stream.destroyed) {
        stream.write(Buffer.alloc(4 * 1024, 0x61));
      }
    }
    if (!stream.destroyed) stream.end();

    const result = await pending;
    expect(getStatus()).toBe(413);
    expect(stream.destroyed).toBe(true);
    expect(result).toMatchObject({ error: "invalid_request" });
  });

  it("resolves the client IP behind a trusted proxy via X-Forwarded-For for rate limiting", async () => {
    const { getStatus } = setupRouteGlobals({
      body: {
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      },
    });
    const stream = new PassThrough();
    const event = {
      context: {},
      node: {
        req: Object.assign(stream, {
          headers: {
            "x-forwarded-for": "198.51.100.77",
            "content-type": "application/json",
          },
          socket: { remoteAddress: "127.0.0.1" },
        }),
      },
    };
    stream.end(
      Buffer.from(
        JSON.stringify({
          client_name: "Claude",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        }),
      ),
    );

    const endpoint = await import("../register.post");
    await endpoint.default(event as never);

    expect(getStatus()).toBe(201);
    expect(rateLimitSpy).toHaveBeenCalledWith("198.51.100.77");
  });

  it("rejects requests over the rate limit with 429 and Retry-After", async () => {
    rateLimitSpy.mockResolvedValueOnce(60);
    const { event, getStatus, responseHeaders } = setupRouteGlobals({
      body: {
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      },
    });

    const endpoint = await import("../register.post");
    const result = await endpoint.default(event as never);

    expect(getStatus()).toBe(429);
    expect(responseHeaders["retry-after"]).toBe(60);
    expect(result).toMatchObject({ error: "too_many_requests" });
  });

  it("supports the complete MCP flow: registration -> login/consent/token -> authenticated tool call", async () => {
    const store = createMemoryMcpOAuthStore();
    sharedStore.current = store;

    const { event, getStatus } = setupRouteGlobals({
      body: {
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      },
      headers: { origin: "https://claude.ai" },
    });

    // 1. Dynamic client registration through the guarded route
    const endpoint = await import("../register.post");
    const registered = (await endpoint.default(event as never)) as {
      client_id: string;
      redirect_uris: string[];
    };
    expect(getStatus()).toBe(201);
    expect(registered.client_id).toMatch(/^mcp_/);

    // 2. OAuth authorize + consent + PKCE code exchange (login flow)
    const issuer = "https://rankheld.example.com";
    const resource = `${issuer}/api/mcp`;
    const secret = "test-secret-with-at-least-32-characters";
    const tokenOptions = { issuer, audience: resource, secret };
    const codeVerifier = "pkce-verifier-value-with-enough-entropy-1234567890";
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    const validated = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: registered.client_id,
        redirectUri: registered.redirect_uris[0],
        codeChallenge,
        codeChallengeMethod: "S256",
        resource,
      },
      store,
      tokenOptions,
    );

    const consent = await store.createConsent({
      clientId: validated.clientId,
      userId: "user-1",
      resource: validated.resource,
      scope: validated.scope,
    });
    const code = await issueAuthorizationCode(
      {
        userId: "user-1",
        clientId: validated.clientId,
        redirectUri: validated.redirectUri,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod,
        resource: validated.resource,
        scope: validated.scope,
        consentId: consent.id,
      },
      store,
    );

    const tokens = await exchangeAuthorizationCode(
      {
        code,
        clientId: registered.client_id,
        redirectUri: registered.redirect_uris[0]!,
        codeVerifier,
        resource,
      },
      store,
      tokenOptions,
    );
    expect(tokens.access_token).toBeTruthy();

    // 3. Bearer verification + MCP tool call
    const auth = await requireMcpBearerAuth(
      `Bearer ${tokens.access_token}`,
      store,
      tokenOptions,
      `${issuer}/.well-known/oauth-protected-resource`,
      async () => true,
    );
    expect(auth.userId).toBe("user-1");
    expect(auth.clientId).toBe(registered.client_id);

    const toolResult = await rankheldListProjects({}, auth, {
      listProjectsForUser: async ({ userId }) => ({
        items: [
          {
            cuid: "proj-1",
            name: `Project for ${userId}`,
            rootUrl: "https://example.com",
            syncStatus: "idle",
            role: "owner",
          },
        ],
        nextCursor: null,
      }),
      getProjectContextForUser: async () => null,
    });

    expect(toolResult.projects).toEqual([
      {
        cuid: "proj-1",
        name: "Project for user-1",
        rootUrl: "https://example.com",
        syncStatus: "idle",
        role: "owner",
      },
    ]);
  });
});
