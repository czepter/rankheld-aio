import type { McpScope } from "./metadata";
import type { McpOAuthStore, McpTokenIssuerOptions } from "./oauth";
import { parseScopes } from "./scope";
import { verifyMcpAccessToken } from "./token";

export type McpRequestAuth = {
  userId: string;
  clientId: string;
  scopes: McpScope[];
  resource: string;
  tokenId: string;
};

export type McpHttpError = Error & {
  statusCode: number;
  headers?: Record<string, string>;
};

function mcpAuthError(
  statusCode: number,
  message: string,
  metadataUrl?: string,
  oauthCode?: "invalid_token",
): McpHttpError {
  const error = new Error(message) as McpHttpError;
  error.statusCode = statusCode;
  if (statusCode === 401 && metadataUrl) {
    // RFC 6750 §3: signal `invalid_token` for a present-but-bad token so the
    // client knows to refresh/re-authorize instead of treating it as merely
    // unauthenticated. A missing token carries no error code.
    const params = oauthCode
      ? `error="${oauthCode}", error_description="${message}", resource_metadata="${metadataUrl}"`
      : `resource_metadata="${metadataUrl}"`;
    error.headers = {
      "WWW-Authenticate": `Bearer ${params}`,
    };
  }
  return error;
}

function bearerToken(authorization: string | undefined) {
  if (!authorization?.startsWith("Bearer ")) return null;
  return authorization.slice("Bearer ".length).trim() || null;
}

export async function requireMcpBearerAuth(
  authorization: string | undefined,
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
  metadataUrl: string,
  isActiveUser: (userId: string) => Promise<boolean>,
): Promise<McpRequestAuth> {
  const token = bearerToken(authorization);
  if (!token) {
    throw mcpAuthError(401, "Missing MCP bearer token", metadataUrl);
  }

  try {
    const claims = await verifyMcpAccessToken(token, tokenOptions);
    const client = await store.findClient(claims.client_id);
    if (!client || client.revokedAt) {
      throw mcpAuthError(
        401,
        "Invalid MCP OAuth client",
        metadataUrl,
        "invalid_token",
      );
    }

    // A revoked consent or banned account must cut off an already-issued
    // access token, not wait for it to expire.
    const consent = await store.findActiveConsent(
      claims.client_id,
      claims.sub,
      tokenOptions.audience,
    );
    if (!consent || !(await isActiveUser(claims.sub))) {
      throw mcpAuthError(
        401,
        "MCP access revoked",
        metadataUrl,
        "invalid_token",
      );
    }

    // A consent replaced by a narrower one takes effect on tokens that were
    // issued (or are refreshed) under the old one.
    const consented = new Set(parseScopes(consent.scope));

    return {
      userId: claims.sub,
      clientId: claims.client_id,
      scopes: parseScopes(claims.scope).filter((scope) => consented.has(scope)),
      resource: tokenOptions.audience,
      tokenId: claims.jti,
    };
  } catch (error) {
    if ((error as Partial<McpHttpError>).statusCode) throw error;
    throw mcpAuthError(
      401,
      "Invalid MCP bearer token",
      metadataUrl,
      "invalid_token",
    );
  }
}
