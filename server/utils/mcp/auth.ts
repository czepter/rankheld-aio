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
): McpHttpError {
  const error = new Error(message) as McpHttpError;
  error.statusCode = statusCode;
  if (statusCode === 401 && metadataUrl) {
    error.headers = {
      "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl}"`,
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
): Promise<McpRequestAuth> {
  const token = bearerToken(authorization);
  if (!token) {
    throw mcpAuthError(401, "Missing MCP bearer token", metadataUrl);
  }

  try {
    const claims = await verifyMcpAccessToken(token, tokenOptions);
    const client = await store.findClient(claims.client_id);
    if (!client || client.revokedAt) {
      throw mcpAuthError(401, "Invalid MCP OAuth client", metadataUrl);
    }

    return {
      userId: claims.sub,
      clientId: claims.client_id,
      scopes: parseScopes(claims.scope),
      resource: tokenOptions.audience,
      tokenId: claims.jti,
    };
  } catch (error) {
    if ((error as Partial<McpHttpError>).statusCode) throw error;
    throw mcpAuthError(401, "Invalid MCP bearer token", metadataUrl);
  }
}
