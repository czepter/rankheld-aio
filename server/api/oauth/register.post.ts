import { clientAddressOf } from "#server/utils/client-address";
import { matchKnownOrigin } from "#server/utils/mcp/known-clients";
import {
  oauthError,
  toOAuthErrorResponse,
} from "#server/utils/mcp/oauth-error";
import { oauthRegisterRetryAfterSeconds } from "#server/utils/mcp/oauth-register-rate-limit";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { registerMcpClient } from "#server/utils/mcp/oauth";
import {
  PayloadTooLargeError,
  readBoundedRawBody,
} from "#server/utils/read-bounded-body";

/** Maximum JSON body size accepted by RFC 7591 dynamic client registration. */
export const OAUTH_REGISTER_MAX_BODY_BYTES = 16 * 1024;

export default defineEventHandler(async (event) => {
  try {
    const retryAfter = await oauthRegisterRetryAfterSeconds(
      clientAddressOf(event),
    );
    if (retryAfter !== null) {
      setResponseHeader(event, "retry-after", retryAfter);
      setResponseStatus(event, 429);
      return {
        error: "too_many_requests",
        error_description: "Too many client registrations; try again later",
      };
    }

    let rawBuffer: Buffer;
    try {
      rawBuffer = await readBoundedRawBody(
        event,
        OAUTH_REGISTER_MAX_BODY_BYTES,
      );
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        throw oauthError(
          413,
          "invalid_request",
          "Registration payload too large",
        );
      }
      throw error;
    }

    const raw = rawBuffer.toString("utf8");
    let body: Record<string, unknown> = {};
    if (raw.length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw oauthError(400, "invalid_request", "Invalid JSON body");
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    }

    const verifiedOrigin = matchKnownOrigin(
      getHeader(event, "origin") ?? getHeader(event, "referer"),
      body.redirect_uris,
    );
    const registration = await registerMcpClient(
      body,
      createPostgresMcpOAuthStore(),
      verifiedOrigin,
    );
    setResponseStatus(event, 201);
    return registration;
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
