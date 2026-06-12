import {
  exchangeAuthorizationCode,
  refreshMcpAccessToken,
} from "#server/utils/mcp/oauth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";

function stringField(body: Record<string, unknown>, key: string) {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) as Record<string, unknown>;
  const grantType = stringField(body, "grant_type");
  const clientId = stringField(body, "client_id");
  const resource = stringField(body, "resource");
  const store = createPostgresMcpOAuthStore();
  const tokenOptions = getMcpTokenIssuerOptions(useRuntimeConfig());

  if (!clientId || !resource) {
    throw createError({
      statusCode: 400,
      message: "client_id and resource are required",
    });
  }

  if (grantType === "authorization_code") {
    const code = stringField(body, "code");
    const redirectUri = stringField(body, "redirect_uri");
    const codeVerifier = stringField(body, "code_verifier");
    if (!code || !redirectUri || !codeVerifier) {
      throw createError({
        statusCode: 400,
        message: "Invalid authorization_code request",
      });
    }

    return exchangeAuthorizationCode(
      { code, clientId, redirectUri, codeVerifier, resource },
      store,
      tokenOptions,
    );
  }

  if (grantType === "refresh_token") {
    const refreshToken = stringField(body, "refresh_token");
    if (!refreshToken) {
      throw createError({
        statusCode: 400,
        message: "refresh_token is required",
      });
    }

    return refreshMcpAccessToken(
      { refreshToken, clientId, resource },
      store,
      tokenOptions,
    );
  }

  throw createError({ statusCode: 400, message: "Unsupported grant_type" });
});
