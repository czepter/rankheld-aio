import { describe, expect, it } from "vitest";

import {
  BingClientError,
  bodyIsApiError,
  classifyBingError,
  isBingReauthError,
  isPermanentBingError,
} from "../errors";

const body = (ErrorCode: number, Message = "x") => ({ ErrorCode, Message });

describe("classifyBingError", () => {
  it.each([
    [3, "AUTH_ERROR"],
    [6, "AUTH_ERROR"],
    [14, "PERMISSION_ERROR"],
    [4, "RATE_LIMIT"],
    [5, "RATE_LIMIT"],
    [11, "SITE_NOT_FOUND"],
    [10, "SITE_NOT_FOUND"],
    [7, "BAD_REQUEST"],
    [8, "BAD_REQUEST"],
    [16, "DEPRECATED"],
    [1, "TRANSIENT"],
    [2, "TRANSIENT"],
    [15, "TRANSIENT"],
  ])("maps ApiErrorCode %i to %s", (code, expected) => {
    expect(classifyBingError(400, body(code)).code).toBe(expected);
  });

  it("maps HTTP 401 to AUTH_ERROR whatever the body says", () => {
    expect(classifyBingError(401, null).code).toBe("AUTH_ERROR");
    expect(classifyBingError(401, body(15)).code).toBe("AUTH_ERROR");
  });

  it("falls back to the status without an ErrorCode", () => {
    expect(classifyBingError(429, null).code).toBe("RATE_LIMIT");
    expect(classifyBingError(403, null).code).toBe("PERMISSION_ERROR");
    expect(classifyBingError(500, null).code).toBe("TRANSIENT");
    expect(classifyBingError(503, "oops").code).toBe("TRANSIENT");
    expect(classifyBingError(400, {}).code).toBe("BAD_REQUEST");
    expect(classifyBingError(404, null).code).toBe("BAD_REQUEST");
  });

  it("reads the error name when only Message is given", () => {
    expect(classifyBingError(400, { Message: "NotAuthorized" }).code).toBe(
      "PERMISSION_ERROR",
    );
  });

  it("reads a body wrapped in d and a string ErrorCode", () => {
    expect(classifyBingError(400, { d: { ErrorCode: "3" } }).code).toBe(
      "AUTH_ERROR",
    );
  });

  it("keeps status, api code and Retry-After, and never the body", () => {
    const error = classifyBingError(
      400,
      { ErrorCode: 4, Message: "secret-text" },
      "GetQueryStats",
      12,
    );
    expect(error.status).toBe(400);
    expect(error.details.apiErrorCode).toBe(4);
    expect(error.retryAfterSeconds).toBe(12);
    expect(error.message).toBe("Bing GetQueryStats failed: RATE_LIMIT");
    expect(error.message).not.toContain("secret-text");
  });
});

describe("bodyIsApiError", () => {
  it("spots an error answer under a 200", () => {
    expect(bodyIsApiError({ ErrorCode: 3, Message: "InvalidApiKey" })).toBe(
      true,
    );
    expect(bodyIsApiError({ d: [] })).toBe(false);
    expect(bodyIsApiError([{ Message: "NotFound" }])).toBe(false);
    expect(bodyIsApiError(null)).toBe(false);
  });
});

describe("error predicates", () => {
  it("flags only AUTH_ERROR for the reauth flow", () => {
    expect(isBingReauthError(new BingClientError("AUTH_ERROR"))).toBe(true);
    expect(isBingReauthError(new BingClientError("PERMISSION_ERROR"))).toBe(
      false,
    );
    expect(isBingReauthError(new Error("x"))).toBe(false);
  });

  it("treats SCHEMA, TRANSIENT and RATE_LIMIT as retryable", () => {
    for (const code of ["SCHEMA", "TRANSIENT", "RATE_LIMIT"] as const) {
      expect(isPermanentBingError(new BingClientError(code))).toBe(false);
    }
    for (const code of [
      "AUTH_ERROR",
      "PERMISSION_ERROR",
      "SITE_NOT_FOUND",
      "BAD_REQUEST",
      "DEPRECATED",
    ] as const) {
      expect(isPermanentBingError(new BingClientError(code))).toBe(true);
    }
  });
});
