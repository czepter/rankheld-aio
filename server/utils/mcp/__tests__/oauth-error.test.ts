import { describe, expect, it } from "vitest";

import {
  isOAuthError,
  oauthError,
  toOAuthErrorResponse,
} from "#server/utils/mcp/oauth-error";

describe("OAuth error responses", () => {
  it("carries the OAuth error code and status", () => {
    const error = oauthError(400, "invalid_grant", "Invalid refresh token");
    expect(error.statusCode).toBe(400);
    expect(error.oauthError).toBe("invalid_grant");
    expect(error.errorDescription).toBe("Invalid refresh token");
    expect(isOAuthError(error)).toBe(true);
  });

  it("maps an OAuth error to an RFC 6749 §5.2 body", () => {
    const error = oauthError(400, "invalid_grant", "Invalid refresh token");
    expect(toOAuthErrorResponse(error)).toEqual({
      statusCode: 400,
      body: {
        error: "invalid_grant",
        error_description: "Invalid refresh token",
      },
    });
  });

  it("maps unknown errors to server_error", () => {
    expect(toOAuthErrorResponse(new Error("boom"))).toEqual({
      statusCode: 500,
      body: {
        error: "server_error",
        error_description: "Unexpected OAuth error",
      },
    });
    expect(isOAuthError(new Error("boom"))).toBe(false);
  });
});
