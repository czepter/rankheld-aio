import { componentLogger } from "#server/infra/logger";
import type { ApiKeyGrant } from "#server/services/mcp/api-keys";
import { MCP_API_KEY_PREFIX } from "~~/shared/utils/mcp-api-keys";

import { scopesForResourcePath, type McpScope } from "./metadata";
import {
  predatesConsent,
  type McpOAuthStore,
  type McpTokenIssuerOptions,
} from "./oauth";
import { parseScopes } from "./scope";
import { verifyMcpAccessToken } from "./token";

const log = componentLogger("mcp");

export type McpRequestAuth = {
  userId: string;
  clientId: string;
  scopes: McpScope[];
  resource: string;
  tokenId: string;
  /** Set when the credential is limited to these projects. */
  projectCuids?: readonly string[] | null;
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
  /** Resources that accept user API keys pass this; the others never do. */
  authenticateApiKey?: (key: string) => Promise<ApiKeyGrant | null>,
): Promise<McpRequestAuth> {
  const token = bearerToken(authorization);
  if (!token) {
    throw mcpAuthError(401, "Missing MCP bearer token", metadataUrl);
  }

  if (authenticateApiKey && token.startsWith(MCP_API_KEY_PREFIX)) {
    let grant: ApiKeyGrant | null;
    try {
      grant = await authenticateApiKey(token);
    } catch (error) {
      log.error({ err: error }, "Unexpected error authenticating MCP API key");
      throw mcpAuthError(503, "Authentication service unavailable");
    }
    // Same answer as for any other bad token: unknown, revoked, expired
    // and banned look alike.
    if (!grant) {
      throw mcpAuthError(
        401,
        "Invalid MCP bearer token",
        metadataUrl,
        "invalid_token",
      );
    }
    return {
      userId: grant.userId,
      clientId: grant.clientId,
      scopes: grant.scopes,
      resource: tokenOptions.audience,
      tokenId: grant.keyId,
      projectCuids: grant.projectCuids,
    };
  }

  let claims: Awaited<ReturnType<typeof verifyMcpAccessToken>>;
  try {
    claims = await verifyMcpAccessToken(token, tokenOptions);
  } catch {
    throw mcpAuthError(
      401,
      "Invalid MCP bearer token",
      metadataUrl,
      "invalid_token",
    );
  }

  try {
    const client = await store.findClient(claims.client_id);
    if (!client || client.revokedAt) {
      throw mcpAuthError(
        401,
        "Invalid MCP OAuth client",
        metadataUrl,
        "invalid_token",
      );
    }

    // A revoked consent, a newer consent replacing a revoked one, or a banned
    // account must cut off an already-issued access token, not wait for expiry.
    const consent = await store.findActiveConsent(
      claims.client_id,
      claims.sub,
      tokenOptions.audience,
    );
    if (
      !consent ||
      predatesConsent(claims.iat, consent) ||
      !(await isActiveUser(claims.sub))
    ) {
      throw mcpAuthError(
        401,
        "MCP access revoked",
        metadataUrl,
        "invalid_token",
      );
    }

    // The consent is the source of truth for what the client may do, not the
    // scope the token was signed with: editing it takes effect on tokens that
    // are already out, narrower or wider. Only scopes the resource can carry
    // count, so an operator scope never rides on a user token.
    const resourceScopes: readonly string[] = scopesForResourcePath(
      new URL(tokenOptions.audience).pathname,
    );
    const consentedScopes = parseScopes(consent.scope).filter((scope) =>
      resourceScopes.includes(scope),
    );

    return {
      userId: claims.sub,
      clientId: claims.client_id,
      scopes: consentedScopes,
      resource: tokenOptions.audience,
      tokenId: claims.jti,
    };
  } catch (error) {
    if ((error as Partial<McpHttpError>).statusCode === 401) throw error;
    log.error({ err: error }, "Unexpected error verifying MCP bearer auth");
    throw mcpAuthError(503, "Authentication service unavailable");
  }
}
