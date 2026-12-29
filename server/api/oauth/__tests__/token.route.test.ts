import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createMemoryMcpOAuthStore,
  issueAuthorizationCode,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import {
  OAUTH_TOKEN_RATE_LIMITS,
  __resetOAuthTokenFallbackForTests,
  oauthTokenRetryAfterSeconds,
} from "#server/utils/mcp/oauth-token-rate-limit";

const mocks = vi.hoisted(() => ({
  getRateLimiter: vi.fn(),
  store: null as ReturnType<typeof createMemoryMcpOAuthStore> | null,
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => mocks.store ?? createMemoryMcpOAuthStore(),
}));

vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: () => ({
    issuer: "https://rankheld.example.com",
    audience: "https://rankheld.example.com/api/mcp",
    secret: "test-secret-with-at-least-32-characters",
  }),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("POST /api/oauth/token guards and normal MCP login/refresh flow (M-1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetOAuthTokenFallbackForTests();
    mocks.store = createMemoryMcpOAuthStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupRoute(options: {
    rawBody: string | Buffer;
    contentType?: string;
    headers?: Record<string, string>;
    ip?: string;
  }) {
    let status = 200;
    const responseHeaders: Record<string, string | number> = {};
    const ip = options.ip ?? "203.0.113.10";
    const reqHeaders: Record<string, string> = {
      ...(options.contentType ? { "content-type": options.contentType } : {}),
      ...options.headers,
    };

    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal("useRuntimeConfig", () => ({}));
    vi.stubGlobal("setResponseStatus", (_e: unknown, code: number) => {
      status = code;
    });
    vi.stubGlobal(
      "setResponseHeader",
      (_e: unknown, key: string, value: string | number) => {
        responseHeaders[key.toLowerCase()] = value;
      },
    );

    const stream = new PassThrough();
    stream.end(
      Buffer.isBuffer(options.rawBody)
        ? options.rawBody
        : Buffer.from(options.rawBody, "utf8"),
    );

    const event = {
      context: { clientAddressResolved: true, clientAddress: ip },
      node: {
        req: Object.assign(stream, {
          headers: reqHeaders,
          socket: { remoteAddress: ip },
        }),
        res: {
          headersSent: false,
          setHeader: (k: string, v: string) => {
            responseHeaders[k.toLowerCase()] = v;
          },
        },
      },
    };
    return { event, getStatus: () => status, responseHeaders };
  }

  it("supports normal MCP authorization_code login and refresh_token renewal with application/x-www-form-urlencoded", async () => {
    mocks.getRateLimiter.mockResolvedValue({
      checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
    });
    const store = mocks.store!;
    const client = await registerMcpClient(
      {
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        scope: "rankheld:project:read offline_access",
      },
      store,
      "Claude",
    );

    const issuer = "https://rankheld.example.com";
    const resource = `${issuer}/api/mcp`;
    const secret = "test-secret-with-at-least-32-characters";
    const codeVerifier = "pkce-verifier-value-with-enough-entropy-1234567890";
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    const validated = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0],
        codeChallenge,
        codeChallengeMethod: "S256",
        resource,
        scope: "rankheld:project:read offline_access",
      },
      store,
      { issuer, audience: resource, secret },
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

    // 1. Exchange authorization_code using standard RFC 6749 form-urlencoded
    const formExchange = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: client.client_id,
      code,
      redirect_uri: client.redirect_uris[0]!,
      code_verifier: codeVerifier,
      resource,
    }).toString();

    const step1 = setupRoute({
      rawBody: formExchange,
      contentType: "application/x-www-form-urlencoded",
    });
    const { default: handler } = await import("../token.post");
    const issued = (await handler(step1.event as never)) as {
      access_token: string;
      refresh_token?: string;
    };
    expect(step1.getStatus()).toBe(200);
    expect(issued.access_token).toBeTruthy();
    expect(issued.refresh_token).toBeTruthy();

    // 2. Refresh token using application/x-www-form-urlencoded (without resource, like Claude)
    const formRefresh = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: client.client_id,
      refresh_token: issued.refresh_token!,
    }).toString();

    const step2 = setupRoute({
      rawBody: formRefresh,
      contentType: "application/x-www-form-urlencoded",
    });
    const refreshed = (await handler(step2.event as never)) as {
      access_token: string;
      refresh_token?: string;
    };
    expect(step2.getStatus()).toBe(200);
    expect(refreshed.access_token).toBeTruthy();
    expect(refreshed.refresh_token).toBeTruthy();
    expect(refreshed.refresh_token).not.toBe(issued.refresh_token);
  });

  it("rejects oversized chunked payloads without Content-Length with 413", async () => {
    mocks.getRateLimiter.mockResolvedValue({
      checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
    });
    const step = setupRoute({
      rawBody: Buffer.alloc(20 * 1024, 0x61),
      contentType: "application/x-www-form-urlencoded",
      headers: { "transfer-encoding": "chunked" },
    });

    const { default: handler } = await import("../token.post");
    const result = await handler(step.event as never);
    expect(step.getStatus()).toBe(413);
    expect(result).toMatchObject({ error: "invalid_request" });
  });

  it("rate-limits per IPv6 /64 subnet and returns 429 with Retry-After", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await expect(
      oauthTokenRetryAfterSeconds("token", "2001:0db8:0000:0003::1"),
    ).resolves.toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(
      "oauth:token:ip:2001:db8:0:3::/64",
      1,
      OAUTH_TOKEN_RATE_LIMITS.token,
      60,
    );

    mocks.getRateLimiter.mockRejectedValue(new Error("Redis down"));
    const init = setupRoute({ rawBody: "{}", contentType: "application/json" });
    const { default: handler } = await import("../token.post");
    void init;

    for (let i = 0; i < OAUTH_TOKEN_RATE_LIMITS.token; i++) {
      const req = setupRoute({
        rawBody: "{}",
        contentType: "application/json",
        ip: `2001:db8:0:8::${(i + 1).toString(16)}`,
      });
      await handler(req.event as never);
    }

    const blocked = setupRoute({
      rawBody: "{}",
      contentType: "application/json",
      ip: "2001:db8:0:8::ffff",
    });
    const res = await handler(blocked.event as never);
    expect(blocked.getStatus()).toBe(429);
    expect(Number(blocked.responseHeaders["retry-after"])).toBeGreaterThan(0);
    expect(res).toMatchObject({ error: "too_many_requests" });
  });
});
