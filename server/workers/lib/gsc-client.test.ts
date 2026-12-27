/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const gscClientMocks = vi.hoisted(() => ({
  request: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    setCredentials = vi.fn();
    request = gscClientMocks.request;
  },
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: vi.fn(async () => ({
    checkRateLimit: gscClientMocks.checkRateLimit,
  })),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  classifyGscRequestError,
  GscClient,
  GscClientError,
  isGscReauthorizationRequiredError,
} from "./gsc-client";

describe("GscClient", () => {
  beforeEach(() => {
    gscClientMocks.request.mockReset();
    gscClientMocks.checkRateLimit.mockReset();
    gscClientMocks.checkRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 999,
      resetAt: Math.floor(Date.now() / 1000) + 3600,
    });
    gscClientMocks.request.mockResolvedValue({ data: { rows: [] } });
  });

  it("requests fresh Search Console data explicitly", async () => {
    const redis = { set: vi.fn(async () => undefined) };
    const client = new GscClient(
      "access-token",
      "refresh-token",
      redis as never,
      "user@example.com",
    );

    await client.query(
      "sc-domain:example.com",
      "daily",
      "2026-06-20",
      "2026-06-25",
    );

    expect(gscClientMocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dimensions: ["date"],
          dataState: "all",
        }),
      }),
    );
  });

  it("returns fetched GSC rows even if Redis fails when recording sync timestamp (RANKH-191)", async () => {
    const fetchedRows = [
      {
        keys: ["2026-06-25"],
        clicks: 12,
        impressions: 340,
        ctr: 0.035,
        position: 4.2,
      },
    ];
    gscClientMocks.request.mockResolvedValue({ data: { rows: fetchedRows } });

    const redis = {
      set: vi.fn(async () => {
        throw new Error("Connection is closed.");
      }),
    };
    const client = new GscClient(
      "access-token",
      "refresh-token",
      redis as never,
      "user@example.com",
    );

    const rows = await client.query(
      "sc-domain:example.com",
      "daily",
      "2026-06-20",
      "2026-06-25",
      0,
      42,
    );

    expect(redis.set).toHaveBeenCalledWith(
      "gsc:property:42:last_sync_at",
      expect.any(String),
    );
    expect(rows).toEqual(fetchedRows);
  });
});

describe("classifyGscRequestError", () => {
  it("classifies Google invalid_grant refresh failures as auth errors", () => {
    const error = {
      message: "invalid_grant",
      response: {
        data: {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        },
      },
    };

    const result = classifyGscRequestError(error);

    expect(result.code).toBe("AUTH_ERROR");
    expect(result.message).toBe(
      "Google authorization expired or was revoked. Reconnect Google Search Console.",
    );
  });

  it("identifies auth errors as requiring Google reauthorization", () => {
    expect(
      isGscReauthorizationRequiredError(
        new GscClientError("Reconnect Google Search Console.", "AUTH_ERROR"),
      ),
    ).toBe(true);

    expect(
      isGscReauthorizationRequiredError(
        new GscClientError("Forbidden", "QUOTA_ERROR"),
      ),
    ).toBe(false);
  });

  const refusal = (status: number, error: unknown) =>
    classifyGscRequestError({
      message: "Request failed",
      response: { status, data: { error } },
    } as never);

  it.each([
    "quotaExceeded",
    "rateLimitExceeded",
    "userRateLimitExceeded",
    "dailyLimitExceeded",
  ])("reads a 403 with reason %s as a quota refusal", (reason) => {
    expect(
      refusal(403, {
        code: 403,
        status: "PERMISSION_DENIED",
        errors: [{ domain: "usageLimits", reason }],
      }).code,
    ).toBe("QUOTA_ERROR");
  });

  it("reads 429 and RESOURCE_EXHAUSTED as quota refusals", () => {
    expect(refusal(429, undefined).code).toBe("QUOTA_ERROR");
    expect(refusal(400, { status: "RESOURCE_EXHAUSTED" }).code).toBe(
      "QUOTA_ERROR",
    );
  });

  it.each([
    { errors: [{ reason: "forbidden" }] },
    { errors: [{ reason: "insufficientPermissions" }] },
    { errors: [{ reason: "accessNotConfigured" }] },
    { status: "PERMISSION_DENIED" },
  ])("reads a 403 about access as ACCESS_DENIED: %o", (error) => {
    expect(refusal(403, error).code).toBe("ACCESS_DENIED");
  });

  it.each([undefined, "Forbidden", {}, { errors: [{ reason: "novel" }] }])(
    "keeps a 403 without a readable reason as QUOTA_ERROR: %o",
    (error) => {
      expect(refusal(403, error).code).toBe("QUOTA_ERROR");
    },
  );

  it("keeps invalid_grant and 401 as auth errors", () => {
    expect(refusal(400, "invalid_grant").code).toBe("AUTH_ERROR");
    expect(refusal(401, { status: "UNAUTHENTICATED" }).code).toBe("AUTH_ERROR");
  });
});
