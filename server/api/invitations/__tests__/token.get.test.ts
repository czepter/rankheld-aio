import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  INVITATION_PREVIEW_RATE_LIMIT,
  __resetInvitationPreviewFallbackForTests,
  invitationPreviewRetryAfterSeconds,
} from "#server/utils/invitation-rate-limit";

const mocks = vi.hoisted(() => ({
  getRateLimiter: vi.fn(),
  previewInvitation: vi.fn(),
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: mocks.getRateLimiter,
}));

vi.mock("#server/services/teams/invitations", () => ({
  previewInvitation: mocks.previewInvitation,
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("GET /api/invitations/[token] headers and rate limit (N-1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetInvitationPreviewFallbackForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupGlobals(ip = "2001:db8:0:9::1") {
    const headers: Record<string, string | number> = {};
    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal(
      "getRouterParam",
      (event: { params?: Record<string, string> }, key: string) =>
        event.params?.[key],
    );
    vi.stubGlobal(
      "setResponseHeader",
      (_e: unknown, key: string, value: string | number) => {
        headers[key.toLowerCase()] = value;
      },
    );
    vi.stubGlobal("createError", (input: Record<string, unknown>) =>
      Object.assign(new Error(String(input.statusMessage ?? "error")), input),
    );
    const event = {
      params: { token: "secret-invite-token" },
      context: { clientAddressResolved: true, clientAddress: ip },
      node: { req: { headers: {}, socket: { remoteAddress: ip } } },
    };
    return { event, headers };
  }

  it("sets no-store, no-referrer, and noindex headers on preview responses", async () => {
    mocks.getRateLimiter.mockResolvedValue({
      checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
    });
    mocks.previewInvitation.mockResolvedValueOnce({
      email: "invitee@example.com",
      hasAccount: false,
    });
    const { event, headers } = setupGlobals();

    const { default: handler } = await import("../[token].get");
    const result = await handler(event as never);

    expect(result).toEqual({
      email: "invitee@example.com",
      hasAccount: false,
    });
    expect(headers["cache-control"]).toBe("private, no-store");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("aggregates IPv6 addresses to /64 and returns 429 with Retry-After when exceeded", async () => {
    const checkRateLimit = vi.fn().mockResolvedValue({ allowed: true });
    mocks.getRateLimiter.mockResolvedValue({ checkRateLimit });

    await expect(
      invitationPreviewRetryAfterSeconds("2001:0db8:0000:0005::1"),
    ).resolves.toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(
      "invitation:preview:ip:2001:db8:0:5::/64",
      1,
      INVITATION_PREVIEW_RATE_LIMIT,
      60,
    );

    // Exercise fallback rate limit enforcement through the route
    mocks.getRateLimiter.mockRejectedValue(new Error("Redis down"));
    mocks.previewInvitation.mockResolvedValue({
      email: "invitee@example.com",
      hasAccount: false,
    });
    setupGlobals("2001:db8:0:7::1");

    const { default: handler } = await import("../[token].get");
    for (let i = 0; i < INVITATION_PREVIEW_RATE_LIMIT; i++) {
      const { event } = setupGlobals(`2001:db8:0:7::${(i + 1).toString(16)}`);
      await handler(event as never);
    }

    const { event, headers } = setupGlobals("2001:db8:0:7::ffff");
    await expect(handler(event as never)).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(Number(headers["retry-after"])).toBeGreaterThan(0);
  });
});
