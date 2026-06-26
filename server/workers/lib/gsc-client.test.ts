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
});
