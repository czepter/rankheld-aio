import { createHmac } from "node:crypto";

import {
  ADMIN_MCP_RESOURCE_PATH,
  canonicalIssuer,
  canonicalMcpResource,
  mcpOAuthBaseUrl,
} from "./metadata";
import type { McpTokenIssuerOptions } from "./oauth";

type RuntimeConfig = {
  betterAuthSecret?: string;
  public?: { betterAuthUrl?: string };
};

export function mcpJwtSecret(config: RuntimeConfig) {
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
  return secret;
}

/**
 * Issuer options for the OAuth endpoints (/authorize, /consent, /token) and
 * for the user MCP. `audience` is the user MCP resource; `adminAudience` makes
 * the admin MCP resource an additionally accepted target on the same
 * authorization server.
 */
export function getMcpTokenIssuerOptions(
  config: RuntimeConfig,
): McpTokenIssuerOptions {
  const baseUrl = mcpOAuthBaseUrl(config);
  return {
    issuer: canonicalIssuer(baseUrl),
    audience: canonicalMcpResource(baseUrl),
    adminAudience: canonicalMcpResource(baseUrl, ADMIN_MCP_RESOURCE_PATH),
    secret: mcpJwtSecret(config),
  };
}

/**
 * Verifier options for the admin MCP endpoint: the audience is the admin
 * resource, so a token minted for the user MCP fails `aud` verification here
 * (and the reverse), regardless of the scopes it carries.
 */
export function getAdminMcpTokenIssuerOptions(
  config: RuntimeConfig,
): McpTokenIssuerOptions {
  const baseUrl = mcpOAuthBaseUrl(config);
  return {
    issuer: canonicalIssuer(baseUrl),
    audience: canonicalMcpResource(baseUrl, ADMIN_MCP_RESOURCE_PATH),
    secret: mcpJwtSecret(config),
  };
}

/**
 * HMAC key for the destructive admin tools' confirm tokens. Derived from the
 * MCP JWT secret with a fixed label, so the admin MCP needs no secret of its
 * own and the JWT signing key is never used directly as an HMAC key for
 * something else. Rotating the JWT secret invalidates outstanding confirm
 * tokens (they live ~1 minute anyway).
 */
export function getAdminMcpConfirmSecret(config: RuntimeConfig): string {
  return createHmac("sha256", mcpJwtSecret(config))
    .update("rankheld:admin-mcp:confirm-token:v1")
    .digest("hex");
}
