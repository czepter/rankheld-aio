import { clientAddressOf } from "#server/utils/client-address";
import {
  exchangeAuthorizationCode,
  refreshMcpAccessToken,
} from "#server/utils/mcp/oauth";
import {
  oauthError,
  toOAuthErrorResponse,
} from "#server/utils/mcp/oauth-error";
import { oauthTokenRetryAfterSeconds } from "#server/utils/mcp/oauth-token-rate-limit";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import {
  PayloadTooLargeError,
  readBoundedFormOrJsonBody,
} from "#server/utils/read-bounded-body";

/** Maximum request body size accepted by the OAuth 2.0 token endpoint. */
export const OAUTH_TOKEN_MAX_BODY_BYTES = 16 * 1024;

function stringField(body: Record<string, unknown>, key: string) {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event) => {
  // RFC 6749 §5.1/§5.3 require token responses to be non-cacheable.
  setResponseHeader(event, "Cache-Control", "no-store");
  setResponseHeader(event, "Pragma", "no-cache");

  try {
    const retryAfter = await oauthTokenRetryAfterSeconds(
      "token",
      clientAddressOf(event),
    );
    if (retryAfter !== null) {
      setResponseHeader(event, "retry-after", retryAfter);
      setResponseStatus(event, 429);
      return {
        error: "too_many_requests",
        error_description: "Too many token requests; try again later",
      };
    }

    let body: Record<string, unknown>;
    try {
      body = await readBoundedFormOrJsonBody(event, OAUTH_TOKEN_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        throw oauthError(
          413,
          "invalid_request",
          "Token request payload too large",
        );
      }
      throw error;
    }

    const grantType = stringField(body, "grant_type");
    const clientId = stringField(body, "client_id");
    const resource = stringField(body, "resource");
    const store = createPostgresMcpOAuthStore();
    const tokenOptions = getMcpTokenIssuerOptions(useRuntimeConfig());

    if (!clientId) {
      throw oauthError(400, "invalid_request", "client_id is required");
    }

    if (grantType === "authorization_code") {
      const code = stringField(body, "code");
      const redirectUri = stringField(body, "redirect_uri");
      const codeVerifier = stringField(body, "code_verifier");
      if (!code || !redirectUri || !codeVerifier || !resource) {
        throw oauthError(
          400,
          "invalid_request",
          "code, redirect_uri, code_verifier and resource are required",
        );
      }

      return await exchangeAuthorizationCode(
        { code, clientId, redirectUri, codeVerifier, resource },
        store,
        tokenOptions,
      );
    }

    if (grantType === "refresh_token") {
      const refreshToken = stringField(body, "refresh_token");
      if (!refreshToken) {
        throw oauthError(400, "invalid_request", "refresh_token is required");
      }

      // `resource` is optional here: refresh tokens are resource-bound at issue
      // time, and clients such as Claude omit it when refreshing.
      return await refreshMcpAccessToken(
        { refreshToken, clientId, resource },
        store,
        tokenOptions,
      );
    }

    throw oauthError(
      400,
      "unsupported_grant_type",
      `Unsupported grant_type: ${grantType ?? "(missing)"}`,
    );
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
