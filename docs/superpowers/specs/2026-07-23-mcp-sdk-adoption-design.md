# MCP SDK Adoption — Design

**Date:** 2026-07-23
**Status:** Approved design → implementation plan pending
**Scope:** Replace the hand-rolled MCP JSON-RPC handler with `@modelcontextprotocol/sdk`, stateful + multi-instance, as a growing product surface.

---

## 1. Background

The Rankheld MCP server (`server/utils/mcp/`, `server/api/mcp/`) is a hand-rolled
JSON-RPC 2.0 implementation with a custom Postgres-backed OAuth 2.0 stack. It
exposes 10 tools. During diagnosis of "Claude connects but never reaches the
allow screen," we established, end-to-end against prod and local dev:

- **The OAuth discovery + challenge chain is correct** (401 + `WWW-Authenticate`,
  protected-resource metadata, AS metadata, DCR, authorize→consent).
- **Root cause of the reported symptom (already fixed):** DCR without an explicit
  `scope` registered only `rankheld:project:read`; clients then requested the full
  advertised `scopes_supported` set at `/authorize`, throwing `invalid_scope`
  (HTTP 400) before the consent redirect. Fixed in `registerMcpClient`
  (`server/utils/mcp/oauth.ts`) by defaulting an omitted DCR scope to the full
  `MCP_SCOPES` set. Proven via `.tmp/mcp-e2e.sh` and regression test
  `server/utils/mcp/__tests__/oauth-client-flow-repro.test.ts`.

The same end-to-end run surfaced **two conformance bugs in the hand-rolled
transport** that break tool *use* after auth succeeds:

1. **Invalid content type:** `tools/call` returns `content: [{ type: "json", … }]`.
   MCP allows only `text | image | audio | resource | resource_link`; clients drop
   the result.
2. **Non-JSON-RPC errors:** tool/method errors surface as an HTTP 404 Nitro error
   envelope (with a leaked stack trace) instead of a JSON-RPC error frame, breaking
   the session.

Rather than patch these in the hand-rolled handler, we adopt the official SDK,
which fixes both by construction and unlocks the roadmap primitives (prompts,
resources, completions, progress/notifications, sampling, elicitation) and broad
multi-client interop.

## 2. Goals

- Replace the hand-rolled transport/tool framing with `@modelcontextprotocol/sdk`.
- **Stateful** Streamable HTTP sessions (required for server-initiated messages).
- **Multi-instance** safe (horizontal scaling behind the reverse proxy).
- Migrate all 10 tools with Zod input **and** output schemas + `structuredContent`.
- Scaffold prompts, resources, completions; wire progress on `analyze_performance`.
- Preserve the custom OAuth stack unchanged (it is proven and Nitro-native).

## 3. Non-goals

- Replacing the custom OAuth with the SDK's Express-shaped auth router.
- Changing tool business logic / repositories (`server/utils/mcp/tools/*`).
- A durable (Postgres) session store — sessions are transient; Redis with TTL.

## 4. Dependencies

- Add `@modelcontextprotocol/sdk` pinned to the latest stable `1.x` (currently
  `1.29.0`).
- Remove the unused alphas `@modelcontextprotocol/server` and
  `@modelcontextprotocol/node` (`2.0.0-alpha.2`).
- Reuse existing `ioredis` (`REDIS_URL`) — same pattern as `server/utils/cache.ts`
  and `server/utils/events.ts`. No new infra, no DB migration.

## 5. Module layout

Nitro routes stay thin adapters; all SDK binding lives under `server/utils/mcp/sdk/`.

```
server/utils/mcp/sdk/
  build-server.ts    # buildRankheldMcpServer(auth): McpServer with tools+prompts+resources+completions
  tool-defs.ts       # name → { inputSchema(zod), outputSchema(zod), requiredScope, annotations }
  prompts.ts         # registerPrompt(...) — guided SEO workflows
  resources.ts       # registerResource(...) — attachable project context / GSC summaries
  session-manager.ts # create / lookup / close transports; Redis session records + EventStore
  redis-event-store.ts # SDK EventStore impl over Redis (SSE resumability / Last-Event-ID)
server/api/mcp/index.post.ts    # JSON-RPC in  → transport.handleRequest(req,res,body)
server/api/mcp/index.get.ts     # SSE stream (server→client push) for an existing session
server/api/mcp/index.delete.ts  # session teardown
```

Retained unchanged: `server/utils/mcp/tools/*` (handlers + repositories),
`server/utils/mcp/{oauth,auth,token,scope,metadata,oauth-store,…}.ts`, all OAuth
routes under `server/api/oauth/*` and `server/routes/.well-known/*`.

Removed: the hand-rolled `handleMcpJsonRpc` + `RANKHELD_MCP_TOOLS` switch in
`server/utils/mcp/server.ts` (tool metadata moves to `sdk/tool-defs.ts`; the
`RANKHELD_MCP_INSTRUCTIONS` constant stays).

## 6. Transport — stateful Streamable HTTP

- `StreamableHTTPServerTransport` with `sessionIdGenerator` enabled. `initialize`
  issues an `Mcp-Session-Id`; the client echoes it on every subsequent request.
- Nitro adapters bridge h3 ↔ Node via `event.node.req` / `event.node.res` for
  three verbs:
  - **POST** `/api/mcp` — JSON-RPC requests/notifications.
  - **GET** `/api/mcp` — long-lived SSE channel for server→client messages
    (progress, notifications, sampling, elicitation).
  - **DELETE** `/api/mcp` — explicit session close.
- The live transport object (and its SSE connection) is in-process and belongs to
  the instance that handled `initialize` ("owner instance").

## 7. Multi-instance strategy

The SDK transport is an in-memory object holding an open SSE socket; it cannot be
serialized across instances. Chosen approach:

- **Sticky routing by `Mcp-Session-Id`** at the reverse proxy (Coolify/Traefik):
  all requests for a session land on its owner instance, so the transport and SSE
  stay in-process and server→client push is local. **Infra dependency:** configure
  Traefik sticky routing keyed on the `Mcp-Session-Id` header (documented in the
  plan; falls back to cookie stickiness if header hashing is unavailable).
- **Redis session record** `mcp:session:{id} → { userId, ownerInstanceId,
  createdAt, lastSeenAt }` with a sliding TTL. Any instance can validate a session
  id, detect a mis-routed request (owner mismatch), observe/expire sessions, and
  reject a token whose `sub` ≠ the session's `userId`.
- **Redis EventStore** implements the SDK `EventStore` interface so a dropped SSE
  reconnect resumes via `Last-Event-ID` (replays missed events), independent of
  which instance is hit.
- **Mis-route handling:** if a request reaches a non-owner instance (sticky miss),
  return `404` with a JSON-RPC "session not found here" so the client reinitializes,
  rather than attempting a cross-instance relay in this cut. A Redis pub/sub relay
  (reusing the `events.ts` pattern) is the documented future upgrade if stickiness
  proves unreliable.

## 8. Auth × session interplay

- Custom OAuth is unchanged. `requireMcpBearerAuth` runs in the POST/GET/DELETE
  adapters **on every request** (access tokens expire in 15 min).
- `auth` (userId, scopes, clientId) is bound into the session record at
  `initialize`. On every later request:
  - Re-verify the Bearer. On `invalid_token`, return `401` + `WWW-Authenticate`
    (unchanged) so the client refreshes; the session record survives the refresh.
  - Reject if the token's `sub` ≠ the session's `userId` (session hijack guard).
- The freshly verified `auth` (current scopes) is used for tool authorization on
  each call, so a re-consented/downgraded token is honored immediately.

## 9. Tools

Register all 10 via `server.registerTool(name, { description, inputSchema,
outputSchema, annotations }, wrapped)`:

- `inputSchema` / `outputSchema`: Zod (converted from the current raw JSON-Schema
  defs). SDK validates input at the boundary — closes the current "handlers trust
  raw input" gap.
- `annotations`: `readOnlyHint` for the 6 read tools; `destructiveHint` /
  mutation-confirmation for the 4 write tools.
- `wrapped`: `requireMcpScope(auth.scopes, def.requiredScope)` → call the existing
  `createRankheldMcpToolHandlers()[name]({ input, auth })` (logic untouched) →
  return `{ content: [{ type: "text", text: JSON.stringify(result) }],
  structuredContent: result }`. **Fixes the `type:"json"` bug.**
- Errors thrown in a handler become proper JSON-RPC error frames (or a tool result
  with `isError: true`). **Fixes the 404 + stack-leak bug.**
- Existing per-tool audit (`recordMcpToolInvocation`) is preserved in the wrapper.

## 10. New primitives (built in this cut; content filled per roadmap)

- **Prompts:** `analyze-seo-drop`, `weekly-performance-review` — guided workflows
  that orchestrate the read tools.
- **Resources:** `project-context://{cuid}`, `gsc-summary://{cuid}` — attachable
  reference data, scoped to the authenticated user.
- **Completions:** project-cuid and keyword-query autocomplete for tool arguments.
- **Progress:** `rankheld_analyze_performance` emits progress notifications over the
  session SSE (relevant given TimescaleDB scan cost on wide ranges).

## 11. Error handling

- Auth failures throw **before** the transport → HTTP 401 + `WWW-Authenticate`
  (unchanged behavior).
- Everything else flows through the SDK → JSON-RPC error frames. No Nitro error
  envelope, no stack traces on the wire.

## 12. Testing

- **Unchanged:** all `server/utils/mcp/tools/__tests__/*` (handler/repository
  logic), the full OAuth suite, the scope regression test.
- **New:**
  - Tool-wrapper tests: content shape (`text` + `structuredContent`), Zod input
    rejection, scope enforcement, audit emission.
  - Session lifecycle: `initialize` issues `Mcp-Session-Id`; POST with a valid id
    routes; DELETE closes; mis-route returns 404; token re-verify per request;
    session-owner mismatch rejected.
  - Redis EventStore: append + replay by `Last-Event-ID`.
  - Prompts / resources / completions: registration + a representative call each.
  - An end-to-end script equivalent to `.tmp/mcp-e2e.sh` promoted to a repeatable
    integration test (login → DCR → consent → token → initialize → tools/list →
    tools/call with real data).

## 13. Risks

1. **h3 ↔ Node bridge for a long-lived GET SSE** — the primary integration seam;
   verify streaming, backpressure, and clean teardown against a real dev request.
2. **Sticky routing dependency** — server→client push correctness relies on the
   proxy honoring `Mcp-Session-Id` affinity; mis-route fallback must be exercised.
3. **ESM subpath imports** (`@modelcontextprotocol/sdk/server/*.js`) under the
   Nuxt/Nitro build — may need a `build.transpile` / nitro externals entry.
4. **Token-expiry mid-session UX** — re-verify path must not tear down a live
   session on a routine token refresh.
5. **Zod ↔ SDK peer version** alignment.

## 14. Build sequence (high level; detailed steps in the implementation plan)

1. Swap dependencies; add build config for SDK ESM subpaths.
2. `tool-defs.ts` (Zod in/out + scope + annotations); `build-server.ts` with tools
   only; wrapper (content/error/audit). Unit-test the wrapper.
3. `redis-event-store.ts` + `session-manager.ts` (Redis session records + TTL).
4. Nitro POST/GET/DELETE adapters over the session manager; auth re-verify.
5. Promote the E2E script to an integration test; green the whole flow stateful.
6. Prompts, resources, completions; progress on `analyze_performance`.
7. Delete hand-rolled `handleMcpJsonRpc` / `RANKHELD_MCP_TOOLS`; update tests.
8. Document Traefik sticky-routing config for deployment.

## 15. Already shipped (pre-req, landed)

- DCR default-scope fix in `server/utils/mcp/oauth.ts`.
- Regression test `oauth-client-flow-repro.test.ts`.
- These make the consent screen work today, independent of this adoption.
