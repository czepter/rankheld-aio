import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OAUTH_TOKEN_RATE_LIMITS,
  __resetOAuthTokenFallbackForTests,
} from "#server/utils/mcp/oauth-token-rate-limit";

const mocks = vi.hoisted(() => ({
  getRateLimiter: vi.fn(),
  revokeRefreshToken: vi.fn(async () => {}),
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: () => ({
    revokeRefreshToken: mocks.revokeRefreshToken,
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

describe("POST /api/oauth/revoke (N-3 & M-1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetOAuthTokenFallbackForTests();
    mocks.getRateLimiter.mockResolvedValue({
      checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupGlobals(options: {
    rawBody?: string | Buffer;
    contentType?: string;
    ip?: string;
  }) {
    const responseHeaders: Record<string, string | number> = {};
    const ip = options.ip ?? "203.0.113.10";
    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal(
      "setResponseHeader",
      (_e: unknown, key: string, value: string | number) => {
        responseHeaders[key.toLowerCase()] = value;
      },
    );
    vi.stubGlobal("createError", (input: Record<string, unknown>) =>
      Object.assign(
        new Error(String(input.message ?? input.statusMessage ?? "error")),
        input,
      ),
    );
    const stream = new PassThrough();
    if (options.rawBody !== undefined) {
      stream.end(
        Buffer.isBuffer(options.rawBody)
          ? options.rawBody
          : Buffer.from(options.rawBody, "utf8"),
      );
    } else {
      stream.end();
    }
    const event = {
      context: { clientAddressResolved: true, clientAddress: ip },
      node: {
        req: Object.assign(stream, {
          headers: options.contentType
            ? { "content-type": options.contentType }
            : {},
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
    return { event, responseHeaders };
  }

  it.each([undefined, "", "null", '"not-an-object"', "[]", "{}"])(
    "returns 400 (never 500) when body is %j",
    async (badBody) => {
      const { event } = setupGlobals({
        rawBody: badBody,
        contentType: "application/json",
      });
      const { default: handler } = await import("../revoke.post");

      await expect(handler(event as never)).rejects.toMatchObject({
        statusCode: 400,
        message: "token is required",
      });
      expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
    },
  );

  it("revokes the hashed refresh token for both JSON and application/x-www-form-urlencoded", async () => {
    const jsonCall = setupGlobals({
      rawBody: JSON.stringify({ token: "rt_secret_token" }),
      contentType: "application/json",
    });
    const { default: handler } = await import("../revoke.post");
    await expect(handler(jsonCall.event as never)).resolves.toEqual({
      ok: true,
    });

    const formCall = setupGlobals({
      rawBody: "token=rt_form_token",
      contentType: "application/x-www-form-urlencoded",
    });
    await expect(handler(formCall.event as never)).resolves.toEqual({
      ok: true,
    });
    expect(mocks.revokeRefreshToken).toHaveBeenCalledTimes(2);
  });

  it("rejects oversized chunked revoke payloads with 413", async () => {
    const { event } = setupGlobals({
      rawBody: Buffer.alloc(20 * 1024, 0x61),
      contentType: "application/x-www-form-urlencoded",
    });
    const { default: handler } = await import("../revoke.post");

    await expect(handler(event as never)).rejects.toMatchObject({
      statusCode: 413,
    });
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rate-limits revoke requests per IPv6 /64 and returns 429 with Retry-After", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis down"));
    setupGlobals({
      rawBody: "token=init",
      contentType: "application/x-www-form-urlencoded",
    });
    const { default: handler } = await import("../revoke.post");

    for (let i = 0; i < OAUTH_TOKEN_RATE_LIMITS.revoke; i++) {
      const { event } = setupGlobals({
        rawBody: `token=rt_${i}`,
        contentType: "application/x-www-form-urlencoded",
        ip: `2001:db8:0:9::${(i + 1).toString(16)}`,
      });
      await handler(event as never);
    }

    const { event, responseHeaders } = setupGlobals({
      rawBody: "token=rt_blocked",
      contentType: "application/x-www-form-urlencoded",
      ip: "2001:db8:0:9::ffff",
    });
    await expect(handler(event as never)).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(Number(responseHeaders["retry-after"])).toBeGreaterThan(0);
  });
});
