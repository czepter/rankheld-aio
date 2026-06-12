export const MCP_SCOPES = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "offline_access",
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export function canonicalMcpResource(baseUrl: string) {
  const url = new URL("/api/mcp", baseUrl);
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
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

export function buildMcpProtectedResourceMetadata(baseUrl: string) {
  const issuer = canonicalIssuer(baseUrl);
  return {
    resource: canonicalMcpResource(baseUrl),
    authorization_servers: [issuer],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ["header"],
  };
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
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    scopes_supported: MCP_SCOPES,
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
