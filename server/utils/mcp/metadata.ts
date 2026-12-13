export const MCP_SCOPES = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:analytics:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "rankheld:keyword:write",
  // Asks search engines to look at URLs (Google URL inspection, IndexNow). No
  // provider cost.
  "rankheld:indexing:write",
  "offline_access",
] as const;

// The admin MCP is a second OAuth resource on the same authorization server.
// Its scope is deliberately NOT part of `MCP_SCOPES`: that list is what the
// user-facing MCP advertises and what a user token may carry, and an operator
// scope must never be grantable on (or leak into) a user-resource token.
export const ADMIN_MCP_SCOPE = "rankheld:admin";
export const ADMIN_MCP_SCOPES = [ADMIN_MCP_SCOPE, "offline_access"] as const;
export const ADMIN_MCP_RESOURCE_PATH = "/api/admin/mcp";

export type McpScope =
  (typeof MCP_SCOPES)[number] | (typeof ADMIN_MCP_SCOPES)[number];

/** Every scope the authorization server knows about (DCR / AS metadata). */
export const ALL_OAUTH_SCOPES: readonly McpScope[] = Array.from(
  new Set<McpScope>([...MCP_SCOPES, ...ADMIN_MCP_SCOPES]),
);

export function isAdminMcpResourcePath(resourcePath: string) {
  return resourcePath.replace(/\/+$/, "") === ADMIN_MCP_RESOURCE_PATH;
}

/** Scopes a token for the given resource path may carry. */
export function scopesForResourcePath(
  resourcePath: string,
): readonly McpScope[] {
  return isAdminMcpResourcePath(resourcePath) ? ADMIN_MCP_SCOPES : MCP_SCOPES;
}

export function canonicalMcpResource(
  baseUrl: string,
  resourcePath = "/api/mcp",
) {
  const url = new URL(resourcePath, baseUrl);
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function canonicalIssuer(baseUrl: string) {
  const url = new URL(baseUrl);
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  url.pathname = "";
  url.search = "";
  url.hash = "";
  return url.origin;
}

export function buildMcpProtectedResourceMetadata(
  baseUrl: string,
  resourcePath = "/api/mcp",
) {
  const issuer = canonicalIssuer(baseUrl);
  return {
    resource: canonicalMcpResource(baseUrl, resourcePath),
    authorization_servers: [issuer],
    scopes_supported: scopesForResourcePath(resourcePath),
    bearer_methods_supported: ["header"],
  };
}

/**
 * RFC 9728 metadata URL for a resource. The user MCP keeps the host-level URL
 * it has always advertised; any other resource uses the path-inserted form
 * (`/.well-known/oauth-protected-resource/<path>`) so a client can tell which
 * resource it is being challenged for.
 */
export function protectedResourceMetadataUrl(
  baseUrl: string,
  resourcePath = "/api/mcp",
) {
  const issuer = canonicalIssuer(baseUrl);
  return resourcePath === "/api/mcp"
    ? `${issuer}/.well-known/oauth-protected-resource`
    : `${issuer}/.well-known/oauth-protected-resource${resourcePath}`;
}

export function buildMcpAuthorizationServerMetadata(baseUrl: string) {
  const issuer = canonicalIssuer(baseUrl);
  return {
    issuer,
    authorization_endpoint: `${issuer}/api/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    jwks_uri: `${issuer}/api/oauth/jwks`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ALL_OAUTH_SCOPES,
  };
}

export function mcpOAuthBaseUrl(config: {
  public?: { betterAuthUrl?: string };
}) {
  return (
    config.public?.betterAuthUrl ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:9999"
  );
}
