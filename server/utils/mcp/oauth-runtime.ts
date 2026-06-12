import {
  canonicalIssuer,
  canonicalMcpResource,
  mcpOAuthBaseUrl,
} from "./metadata";
import type { McpTokenIssuerOptions } from "./oauth";

export function getMcpTokenIssuerOptions(config: {
  betterAuthSecret?: string;
  public?: { betterAuthUrl?: string };
}): McpTokenIssuerOptions {
  const baseUrl = mcpOAuthBaseUrl(config);
  const secret =
    process.env.MCP_OAUTH_JWT_SECRET ||
    config.betterAuthSecret ||
    process.env.BETTER_AUTH_SECRET;

  if (!secret) {
    throw createError({
      statusCode: 500,
      message: "MCP OAuth JWT secret is not configured",
    });
  }

  return {
    issuer: canonicalIssuer(baseUrl),
    audience: canonicalMcpResource(baseUrl),
    secret,
  };
}
