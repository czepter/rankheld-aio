import { timingSafeEqual } from "node:crypto";
import type { AdminPrincipal } from "#server/utils/mcp/sdk/principal";
import { ADMIN_MCP_SCOPE } from "#server/utils/mcp/metadata";
import { hasScope, parseScopes } from "#server/utils/mcp/scope";
import { verifyMcpAccessToken } from "#server/utils/mcp/token";
import type {
  McpOAuthStore,
  McpTokenIssuerOptions,
} from "#server/utils/mcp/oauth";

export class AdminMcpAuthError extends Error {
  statusCode: 401 | 403;
  headers: Record<string, string>;
  constructor(
    message = "Unauthorized",
    options: {
      statusCode?: 401 | 403;
      /** RFC 9728 URL a client follows to discover the authorization server. */
      metadataUrl?: string;
      /** RFC 6750 error code for a present-but-rejected token. */
      oauthCode?: "invalid_token" | "insufficient_scope";
    } = {},
  ) {
    super(message);
    this.name = "AdminMcpAuthError";
    this.statusCode = options.statusCode ?? 401;
    const params = ['realm="admin-mcp"'];
    if (options.oauthCode) {
      params.push(
        `error="${options.oauthCode}"`,
        `error_description="${message}"`,
      );
    }
    if (options.metadataUrl) {
      params.push(`resource_metadata="${options.metadataUrl}"`);
    }
    this.headers = { "WWW-Authenticate": `Bearer ${params.join(", ")}` };
  }
}

export function getAdminMcpSecret(): string {
  const secret = process.env.ADMIN_MCP_TOKEN;
  if (!secret) {
    throw new Error("ADMIN_MCP_TOKEN not configured");
  }
  return secret;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function bearerToken(authorizationHeader: string | undefined) {
  const prefix = "Bearer ";
  if (!authorizationHeader || !authorizationHeader.startsWith(prefix)) {
    return null;
  }
  return authorizationHeader.slice(prefix.length).trim() || null;
}

export function requireAdminMcpToken(
  authorizationHeader: string | undefined,
): AdminPrincipal {
  const secret = getAdminMcpSecret();
  const presented = bearerToken(authorizationHeader);
  if (!presented || !safeEqual(presented, secret)) {
    throw new AdminMcpAuthError();
  }
  return { kind: "admin", subject: "admin" };
}

export type AdminMcpAuthDeps = {
  store: McpOAuthStore;
  /** Verifier options whose `audience` is the admin MCP resource. */
  tokenOptions: McpTokenIssuerOptions;
  /** Metadata URL advertised in the 401 challenge. */
  metadataUrl: string;
  /** Live role check — see services/mcp/admin-access.ts. */
  isActiveAdminUser: (userId: string) => Promise<boolean>;
};

/**
 * Authenticate one admin MCP request. Accepts either
 * 1. the static `ADMIN_MCP_TOKEN` (CLI/server clients, unchanged), or
 * 2. an OAuth access token issued for the admin resource to a user who is an
 *    admin right now.
 *
 * Runs on every POST/GET/DELETE. Throws a plain Error when ADMIN_MCP_TOKEN is
 * unset: the surface stays fail-closed (the same secret keys the destructive
 * tools' confirm tokens), so OAuth is never reachable on a deployment that
 * has not configured the admin MCP.
 */
export async function authenticateAdminMcpRequest(
  authorizationHeader: string | undefined,
  deps: AdminMcpAuthDeps,
): Promise<AdminPrincipal> {
  const secret = getAdminMcpSecret();
  const presented = bearerToken(authorizationHeader);
  const challenge = { metadataUrl: deps.metadataUrl };

  if (!presented) {
    // No credential at all: a bare challenge (no `error`) is what tells an
    // OAuth-capable client to start discovery.
    throw new AdminMcpAuthError("Unauthorized", challenge);
  }

  if (safeEqual(presented, secret)) {
    return { kind: "admin", subject: "admin" };
  }

  const invalid = () =>
    new AdminMcpAuthError("Invalid admin MCP bearer token", {
      ...challenge,
      oauthCode: "invalid_token",
    });

  let claims: Awaited<ReturnType<typeof verifyMcpAccessToken>>;
  try {
    // `aud` is the admin resource, so a user-MCP token fails right here.
    claims = await verifyMcpAccessToken(presented, deps.tokenOptions);
  } catch {
    throw invalid();
  }

  if (!hasScope(parseScopes(claims.scope), ADMIN_MCP_SCOPE)) {
    throw new AdminMcpAuthError("Missing required scope", {
      ...challenge,
      statusCode: 403,
      oauthCode: "insufficient_scope",
    });
  }

  const client = await deps.store.findClient(claims.client_id);
  if (!client || client.revokedAt) throw invalid();

  // Revoking the connector on the account page deletes the consent; honour it
  // immediately instead of letting an already-issued access token run out.
  const consent = await deps.store.findActiveConsent(
    claims.client_id,
    claims.sub,
    deps.tokenOptions.audience,
  );
  if (!consent) throw invalid();

  // Authenticated, but no longer (or never) an operator. 403 rather than 401:
  // refreshing the token cannot fix this.
  if (!(await deps.isActiveAdminUser(claims.sub))) {
    throw new AdminMcpAuthError("Admin access required", {
      statusCode: 403,
    });
  }

  return {
    kind: "admin",
    subject: "oauth",
    userId: claims.sub,
    clientId: claims.client_id,
  };
}
