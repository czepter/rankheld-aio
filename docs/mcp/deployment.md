# OAuth-User MCP: Multi-Instance Deployment

The OAuth-user MCP server is stateful and must be deployed across multiple instances with sticky routing to ensure session affinity.

## Instance Identity

Each container must set a unique `MCP_INSTANCE_ID` environment variable. This value is used to track session ownership across the fleet and is recorded in Redis when a session initializes. If not set, the instance falls back to `process.pid`, which is process-scoped and not suitable for production deployments.

Example:

```bash
MCP_INSTANCE_ID=$HOSTNAME  # or use a container orchestration label
```

The instance ID is consumed by `server/utils/mcp/user/session.ts` in the `userMcpSessionManager()` function and recorded in the `ownerInstanceId` field of each `McpSessionRecord` in Redis.

## Sticky Routing (Traefik / Coolify)

Configure Traefik or Coolify to route all requests for a given session to the instance that owns its live transport.

**Routing key:** `Mcp-Session-Id` header

All `/api/mcp*` requests must be sticky-routed based on the `Mcp-Session-Id` header. The client includes this header to specify which session to operate on. Requests without a session ID (e.g., initial POST to create a new session) may land on any instance.

**Fallback routing:** If cookie-based sticky routing is available, it can serve as a backup (though header-based routing is preferred for explicit session tracking).

## Mis-Route Fallback: 404 Re-initialization

The same 404 answers a request whose token carries other scopes than the session was initialised with (for example after the user narrowed the consent), or an API key whose project selection changed. The session is closed first.

If a request for an existing session lands on a non-owner instance (e.g. due to a load balancer miss or instance restart), the session manager throws `SessionNotFoundHere` and returns HTTP 404.

The client must treat a 404 as a signal to reinitialize the session: send a new `POST /api/mcp` request with NO `Mcp-Session-Id` header (there is no separate `/api/mcp/user/initialize` route). The server will provision a fresh session and return its ID; the new session will be owned by whichever instance handles that request.

This behavior is implemented in `server/utils/mcp/sdk/session-manager.ts`:

- `getOrCreateTransport()` checks the local `Map<string, StreamableHTTPServerTransport>` for an in-process session transport
- If the session ID is not found locally but exists in Redis (owned by another instance), the error is thrown rather than fabricating a duplicate transport
- The calling route handler in `server/utils/mcp/user/session.ts` catches `SessionNotFoundHere` and returns 404

## Shared Redis

All instances share a single `REDIS_URL` connection pool. Session records are persisted under the key prefix `mcp:user:session:` with a sliding TTL.

```
REDIS_URL=redis://redis-host:6379
```

### Session Record Structure

Each session record is stored at `mcp:user:session:{sessionId}` and contains:

- `principal`: authenticated user identity (userId, clientId, scopes, and for a limited API key its projectCuids). The key itself is never stored here
- `ownerInstanceId`: the instance ID holding the live transport
- `createdAt`: session initialization timestamp
- `lastSeenAt`: last request timestamp

The `lastSeenAt` field is updated on every request (via `touch()`), keeping the session TTL sliding.

### Session TTL

Sessions expire after **30 minutes** of inactivity. The TTL is configured in `userMcpSessionManager()` as `ttlSeconds: 60 * 30`.

Event replay for SSE is stored separately in the Redis event store (`createRedisEventStore(redis)`, called with no options in `session.ts`), which uses its own independent defaults: key prefix `mcp:events:` and a 3600s (1 hour) TTL. This is NOT tied to the 1800s (30 minute) session-record TTL above — event history can outlive or expire independently of the session record.

## Deployment Checklist

- [ ] Set `MCP_INSTANCE_ID` to a unique, stable identifier per container (e.g., hostname, pod name, replica index)
- [ ] Configure Traefik/Coolify sticky routing on `Mcp-Session-Id` header for `/api/mcp*` routes
- [ ] Verify all instances share the same `REDIS_URL`
- [ ] Ensure client code handles 404 responses by reinitializing the session
- [ ] Monitor session creation and TTL expiration via Redis key expirations
