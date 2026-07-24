import { timingSafeEqual } from "node:crypto";
import type { AdminPrincipal } from "#server/utils/mcp/sdk/principal";

export class AdminMcpAuthError extends Error {
  statusCode = 401 as const;
  headers = { "WWW-Authenticate": 'Bearer realm="admin-mcp"' };
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AdminMcpAuthError";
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

export function requireAdminMcpToken(
  authorizationHeader: string | undefined,
): AdminPrincipal {
  const secret = getAdminMcpSecret();
  const prefix = "Bearer ";
  if (!authorizationHeader || !authorizationHeader.startsWith(prefix)) {
    throw new AdminMcpAuthError();
  }
  const presented = authorizationHeader.slice(prefix.length);
  if (!safeEqual(presented, secret)) {
    throw new AdminMcpAuthError();
  }
  return { kind: "admin", subject: "admin" };
}
