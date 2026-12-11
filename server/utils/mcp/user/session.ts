import type { H3Event } from "h3";

import { getRedis } from "#server/infra/redis";
import {
  McpSessionManager,
  SessionNotFoundHere,
  type McpSessionRecord,
} from "#server/utils/mcp/sdk/session-manager";
import { createRedisEventStore } from "#server/utils/mcp/sdk/redis-event-store";
import type { Principal } from "#server/utils/mcp/sdk/principal";
import {
  requireMcpBearerAuth,
  type McpRequestAuth,
} from "#server/utils/mcp/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { isActiveUser } from "#server/services/mcp/admin-access";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { canonicalIssuer } from "#server/utils/mcp/metadata";
import { buildUserMcpServer } from "./build-user-server";

let manager: McpSessionManager | undefined;

export function userMcpSessionManager(): McpSessionManager {
  if (manager) return manager;
  const redis = getRedis();
  manager = new McpSessionManager({
    redis,
    keyPrefix: "mcp:user:session:",
    ttlSeconds: 60 * 30,
    instanceId: process.env.MCP_INSTANCE_ID ?? process.pid.toString(),
    eventStore: createRedisEventStore(redis),
    buildServer: (record, sessionId) => buildUserMcpServer(record, sessionId),
  });
  return manager;
}

/** Test seam: inject a fake manager so route-level tests don't touch Redis. */
export function __setUserMcpManagerForTests(m: McpSessionManager) {
  manager = m;
}

export function userPrincipalFromAuth(
  auth: McpRequestAuth,
): Extract<Principal, { kind: "user" }> {
  return {
    kind: "user",
    userId: auth.userId,
    clientId: auth.clientId,
    scopes: auth.scopes,
  };
}

function sameScopes(left: readonly string[], right: readonly string[]) {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((scope) => b.has(scope));
}

export async function handleUserMcpRequest(event: H3Event): Promise<void> {
  const config = useRuntimeConfig();
  const baseUrl =
    config.public.betterAuthUrl ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:9999";
  const metadataUrl = `${canonicalIssuer(baseUrl)}/.well-known/oauth-protected-resource`;

  const auth = await requireMcpBearerAuth(
    getHeader(event, "authorization") ?? undefined,
    createPostgresMcpOAuthStore(),
    getMcpTokenIssuerOptions(config),
    metadataUrl,
    isActiveUser,
  );

  const mgr = userMcpSessionManager();
  const sessionId = getHeader(event, "mcp-session-id") ?? undefined;

  let storedScopes: string[] | undefined;

  // Owner guard first, for ANY request naming a session (DELETE included) —
  // must run before any session action so a mismatched caller can never
  // close or otherwise act on someone else's session.
  if (sessionId) {
    const existing = await mgr.lookupRecord(sessionId);
    if (!existing) {
      // Record gone (TTL expired, or deleted) -> never serve a possibly-orphaned
      // local transport for this id, which could still be bound to a DIFFERENT
      // user's principal. Evict any orphaned in-process transport and force the
      // client to reinitialize.
      await mgr.close(sessionId).catch(() => {});
      setResponseStatus(event, 404);
      return;
    }
    if (
      existing.principal.kind !== "user" ||
      existing.principal.userId !== auth.userId ||
      existing.principal.clientId !== auth.clientId
    ) {
      setResponseStatus(event, 403);
      return;
    }
    storedScopes = existing.principal.scopes;
  }

  if (event.method === "DELETE") {
    if (!sessionId) {
      setResponseStatus(event, 400);
      return;
    }
    await mgr.close(sessionId);
    setResponseStatus(event, 204);
    return;
  }

  // The session's server was built with the scopes of `initialize`. A token
  // with other scopes closes it; the client answers the 404 by initialising
  // again, which builds a server with the current ones.
  if (sessionId && storedScopes && !sameScopes(storedScopes, auth.scopes)) {
    await mgr.close(sessionId);
    setResponseStatus(event, 404);
    return;
  }

  if (event.method === "GET" && !sessionId) {
    // GET must never provision a new session — only POST may initialize.
    setResponseStatus(event, 400);
    return;
  }

  const record: McpSessionRecord | null = sessionId
    ? null
    : {
        principal: userPrincipalFromAuth(auth),
        ownerInstanceId: "",
        createdAt: 0,
        lastSeenAt: 0,
      };

  const body = event.method === "POST" ? await readBody(event) : undefined;
  try {
    const { transport } = await mgr.getOrCreateTransport(sessionId, record);
    await transport.handleRequest(event.node.req, event.node.res, body);
    event._handled = true;
  } catch (error) {
    if (error instanceof SessionNotFoundHere) {
      setResponseStatus(event, 404);
      return;
    }
    throw error;
  }
}
