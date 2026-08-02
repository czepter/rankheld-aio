import type { H3Event } from "h3";

import { getRedis } from "#server/infra/redis";
import {
  McpSessionManager,
  SessionNotFoundHere,
  type McpSessionRecord,
} from "#server/utils/mcp/sdk/session-manager";
import { createRedisEventStore } from "#server/utils/mcp/sdk/redis-event-store";
import {
  AdminMcpAuthError,
  requireAdminMcpToken,
} from "#server/utils/mcp/admin/auth";
import { toSafeMcpServiceError } from "#server/utils/mcp/error-boundary";
import { componentLogger } from "#server/infra/logger";
import { buildAdminMcpServer } from "./build-admin-server";

const log = componentLogger("mcp");

let manager: McpSessionManager | undefined;

export function adminMcpSessionManager(): McpSessionManager {
  if (manager) return manager;
  const redis = getRedis();
  manager = new McpSessionManager({
    redis,
    // A prefix distinct from the user server's, so an id minted by one
    // surface can never resolve against the other.
    keyPrefix: "mcp:admin:session:",
    ttlSeconds: 60 * 30,
    instanceId: process.env.MCP_INSTANCE_ID ?? process.pid.toString(),
    eventStore: createRedisEventStore(redis, {
      keyPrefix: "mcp:admin:events:",
    }),
    buildServer: (record, sessionId) => buildAdminMcpServer(record, sessionId),
  });
  return manager;
}

/** Test seam: inject a fake manager so route-level tests don't touch Redis. */
export function __setAdminMcpManagerForTests(m: McpSessionManager) {
  manager = m;
}

export async function handleAdminMcpRequest(event: H3Event): Promise<void> {
  // Throws AdminMcpAuthError (401 + WWW-Authenticate) before anything else
  // runs, and throws a plain Error when ADMIN_MCP_TOKEN is unset — the surface
  // is fail-closed, not open-by-default, when unconfigured.
  const principal = requireAdminMcpToken(getHeader(event, "authorization"));

  const mgr = adminMcpSessionManager();
  const sessionId = getHeader(event, "mcp-session-id") ?? undefined;

  if (sessionId) {
    const existing = await mgr.lookupRecord(sessionId);
    if (!existing) {
      // Record gone (TTL expired, or closed elsewhere) -> never serve a
      // possibly-orphaned local transport for this id. Evict it and make the
      // client reinitialize.
      await mgr.close(sessionId).catch(() => {});
      setResponseStatus(event, 404);
      return;
    }
    if (existing.principal.kind !== "admin") {
      setResponseStatus(event, 403);
      return;
    }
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

  if (event.method === "GET" && !sessionId) {
    // GET opens the SSE stream for an existing session; only POST may
    // initialize one.
    setResponseStatus(event, 400);
    return;
  }

  const record: McpSessionRecord | null = sessionId
    ? null
    : {
        principal,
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

/**
 * Single error boundary for all three admin MCP verbs.
 *
 * Nothing here may hand an internal message to the caller: this endpoint is
 * reachable by anyone who can hit the host, and the 401 branch in particular
 * is exercised by unauthenticated traffic. `ServiceError`s are translated
 * through the shared MCP boundary; everything else gets a fixed message with
 * the real detail kept in the server log.
 */
export function respondToAdminMcpError(event: H3Event, error: unknown): never {
  if (error instanceof AdminMcpAuthError) {
    for (const [key, value] of Object.entries(error.headers)) {
      setHeader(event, key, value);
    }
    throw createError({ statusCode: 401, message: error.message });
  }

  if (error instanceof SessionNotFoundHere) {
    throw createError({ statusCode: 404, message: error.message });
  }

  // `getAdminMcpSecret()` throws this when ADMIN_MCP_TOKEN is unset. Report it
  // as "not configured" rather than 500 — the surface is off by design in that
  // deployment, and an operator reading a 503 here has the answer immediately.
  if (
    error instanceof Error &&
    /ADMIN_MCP_TOKEN not configured/.test(error.message)
  ) {
    throw createError({
      statusCode: 503,
      message: "Admin MCP is not configured on this deployment.",
    });
  }

  const safe = toSafeMcpServiceError(error);
  if (safe) {
    throw createError({ statusCode: safe.statusCode, message: safe.message });
  }

  log.error({ err: error }, "Unhandled admin MCP error");
  throw createError({
    statusCode: 500,
    message: "An unexpected error occurred.",
  });
}
