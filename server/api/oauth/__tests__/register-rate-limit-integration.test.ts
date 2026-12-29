import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryMcpOAuthStore } from "#server/utils/mcp/oauth";
import {
  OAUTH_REGISTER_RATE_LIMITS,
  __resetOAuthRegisterFallbackForTests,
} from "#server/utils/mcp/oauth-register-rate-limit";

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

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("POST /api/oauth/register with real rate limiter & proxy IP resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetOAuthRegisterFallbackForTests();
    mocks.store = createMemoryMcpOAuthStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function makeEvent(xff: string, body: Record<string, unknown>) {
    let status: number | undefined;
    const responseHeaders: Record<string, string | number> = {};
    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal(
      "getHeader",
      (
        e: { node: { req: { headers: Record<string, string> } } },
        name: string,
      ) => e.node.req.headers[name.toLowerCase()],
    );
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
    stream.end(Buffer.from(JSON.stringify(body)));
    const event = {
      context: {},
      node: {
        req: Object.assign(stream, {
          headers: {
            "x-forwarded-for": xff,
            "content-type": "application/json",
          },
          socket: { remoteAddress: "127.0.0.1" },
        }),
      },
    };
    return { event, getStatus: () => status, responseHeaders };
  }

  it("enforces per-/64 IPv6 fallback rate limits through the real route handler when Redis is unavailable", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis unavailable"));
    makeEvent("2001:db8:0:42::1", {
      client_name: "Init",
      redirect_uris: ["https://client.example.com/cb"],
    });
    const { default: handler } = await import("../register.post");

    for (let i = 0; i < OAUTH_REGISTER_RATE_LIMITS.ip; i++) {
      // Rotate IPv6 host bits within the same /64 behind the trusted proxy
      const { event, getStatus } = makeEvent(
        `2001:db8:0:42::${(i + 1).toString(16)}`,
        {
          client_name: `Client ${i}`,
          redirect_uris: ["https://client.example.com/cb"],
        },
      );
      await handler(event as never);
      expect(getStatus()).toBe(201);
    }

    // Next request from another host in the same /64 must receive 429 + Retry-After
    const { event, getStatus, responseHeaders } = makeEvent(
      "2001:db8:0:42::beef",
      {
        client_name: "Blocked",
        redirect_uris: ["https://client.example.com/cb"],
      },
    );
    const result = await handler(event as never);
    expect(getStatus()).toBe(429);
    expect(Number(responseHeaders["retry-after"])).toBeGreaterThan(0);
    expect(result).toMatchObject({ error: "too_many_requests" });
  });
});
