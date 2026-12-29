import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RESEND_VERIFICATION_RATE_LIMITS,
  __resetResendVerificationFallbackForTests,
  resendVerificationRetryAfterSeconds,
} from "#server/utils/resend-verification-rate-limit";

const mocks = vi.hoisted(() => ({
  getRateLimiter: vi.fn(),
  resendVerification: vi.fn(async () => ({ ok: true as const })),
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/services/auth/resend-verification", () => ({
  resendVerification: mocks.resendVerification,
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("POST /api/resend-verification rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetResendVerificationFallbackForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rate-limits per email address and per IP (/64 for IPv6)", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await expect(
      resendVerificationRetryAfterSeconds(
        "2001:0db8:0000:0001::1",
        "User@Example.COM ",
      ),
    ).resolves.toBeNull();

    expect(checkRateLimit).toHaveBeenCalledTimes(2);
    expect(checkRateLimit).toHaveBeenNthCalledWith(
      1,
      "resend-verification:ip:2001:db8:0:1::/64",
      1,
      RESEND_VERIFICATION_RATE_LIMITS.ip,
      600,
    );
    // Email key must be normalized and hashed (not raw email PII).
    const emailKey = checkRateLimit.mock.calls[1]![0] as string;
    expect(emailKey).toMatch(/^resend-verification:email:[0-9a-f]{64}$/);
    expect(emailKey).not.toContain("example.com");
  });

  it("returns 429 with Retry-After from the route when per-email limit is exceeded", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis down"));
    const headers: Record<string, string | number> = {};

    const { default: handler } = await import("../resend-verification.post");
    const makeEvent = (ip: string) => ({
      method: "POST",
      context: { clientAddressResolved: true, clientAddress: ip },
      node: {
        req: {
          method: "POST",
          headers: { "content-type": "application/json" },
          socket: { remoteAddress: ip },
        },
        res: {
          setHeader: (k: string, v: string | number) => {
            headers[k.toLowerCase()] = v;
          },
          getHeader: (k: string) => headers[k.toLowerCase()],
        },
      },
      _requestBody: JSON.stringify({ email: "victim@example.com" }),
    });

    // Different IPs targeting the same email hit the per-email limit.
    for (let i = 0; i < RESEND_VERIFICATION_RATE_LIMITS.email; i++) {
      const res = await handler(makeEvent(`198.51.100.${i + 1}`) as never);
      expect(res).toEqual({ ok: true });
    }
    expect(mocks.resendVerification).toHaveBeenCalledWith(
      { email: "victim@example.com" },
      expect.any(String),
      process.env.BETTER_AUTH_SECRET,
    );

    await expect(
      handler(makeEvent("198.51.100.99") as never),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(Number(headers["retry-after"])).toBeGreaterThan(0);
    expect(mocks.resendVerification).toHaveBeenCalledTimes(
      RESEND_VERIFICATION_RATE_LIMITS.email,
    );
  });

  it("returns 429 with Retry-After from the route when per-IP limit is exceeded across different emails", async () => {
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis down"));
    const headers: Record<string, string | number> = {};

    const { default: handler } = await import("../resend-verification.post");
    const makeEvent = (email: string) => ({
      method: "POST",
      context: {
        clientAddressResolved: true,
        clientAddress: "2001:db8:0:2::dead",
      },
      node: {
        req: {
          method: "POST",
          headers: { "content-type": "application/json" },
          socket: { remoteAddress: "2001:db8:0:2::dead" },
        },
        res: {
          setHeader: (k: string, v: string | number) => {
            headers[k.toLowerCase()] = v;
          },
          getHeader: (k: string) => headers[k.toLowerCase()],
        },
      },
      _requestBody: JSON.stringify({ email }),
    });

    for (let i = 0; i < RESEND_VERIFICATION_RATE_LIMITS.ip; i++) {
      const res = await handler(makeEvent(`user${i}@example.com`) as never);
      expect(res).toEqual({ ok: true });
    }

    await expect(
      handler(makeEvent("overflow@example.com") as never),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(Number(headers["retry-after"])).toBeGreaterThan(0);
  });
});
