import {
  exchangeAuthorizationCode,
  refreshMcpAccessToken,
} from "#server/utils/mcp/oauth";
import {
  oauthError,
  toOAuthErrorResponse,
} from "#server/utils/mcp/oauth-error";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";

function stringField(body: Record<string, unknown>, key: string) {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event) => {
  // RFC 6749 §5.1/§5.3 require token responses to be non-cacheable.
  setResponseHeader(event, "Cache-Control", "no-store");
  setResponseHeader(event, "Pragma", "no-cache");

  try {
    const body = ((await readBody(event)) ?? {}) as Record<string, unknown>;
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
