import { describe, expect, it } from "vitest";

import {
  classifyGscRequestError,
  GscClientError,
  isGscReauthorizationRequiredError,
} from "./gsc-client";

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
