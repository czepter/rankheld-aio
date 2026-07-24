# Admin MCP — Design

**Date:** 2026-07-24
**Status:** Approved design → implementation plan pending
**Scope:** A new operator-only MCP server exposing operational internals —
worker-task schedules (read + trigger), task-event logs, BullMQ queue inspection
and remediation, and system/user stats — over a stateful Streamable HTTP
transport built on `@modelcontextprotocol/sdk`.

---

## 1. Background

The existing Rankheld MCP (`server/utils/mcp/`, `server/api/mcp/`) is a
**user-facing** surface: OAuth-authenticated, scoped to the authenticated user's
own projects, exposing read/write tools over SEO/GSC/CWV data. It is currently a
hand-rolled JSON-RPC handler; a separate approved design
(`2026-07-23-mcp-sdk-adoption-design.md`) migrates it to the MCP SDK with
stateful, multi-instance Streamable HTTP.

Operating the system (inspecting schedules, reading job logs, retrying failed
queue jobs, checking DataForSEO balance) currently requires the admin web UI or
direct DB/Redis access. The goal is to let the operator drive these tasks from an
MCP client (e.g. Claude) — "show me failed SERP jobs and retry them", "trigger the
DataForSEO locations sync", "which cron last errored".

This is a **distinct server** from the user MCP: different principal (operator, not
end-user), different auth (env token, not OAuth), different tool surface
(operational, not per-project SEO data).

### Relationship to the SDK-adoption design

The admin MCP is the **first adopter** of the MCP SDK in this codebase. It is
greenfield and uses env-token auth, so it carries none of the OAuth coupling that
makes the user-MCP migration delicate. Building it first de-risks and proves the
shared SDK foundation (session management, Redis EventStore, tool wrapper) that
the user-MCP migration will then reuse. The foundation is therefore designed to be
**principal-parameterized** from the start.

---

## 2. Goals

- New MCP server exposing admin operations: schedules, logs, queues, stats.
- **Env-token auth** on a **separate endpoint** (`/api/admin/mcp`) — no OAuth,
  no consent, no DCR.
- **Stateful** Streamable HTTP sessions (SSE for server→client push), **multi-
  instance safe**, mirroring the user-MCP SDK design.
- Mutating tools gated by a **confirm-token** (dry-run → confirm) pattern.
- Every invocation **audited**; mutations also emit a `workerTaskEvents` row.
- Establish a **reusable, principal-parameterized `sdk/` foundation** the pending
  user-MCP migration can adopt.

## 3. Non-goals

- Replacing or touching the user-facing MCP or its OAuth stack (that is the
  separate SDK-adoption design; this work must not regress it).
- Changing worker/queue/schedule business logic — the admin tools wrap existing
  functions (`worker-task-schedules.ts`, `queues.ts`, admin API logic).
- Role-based access within admin (single operator principal; no per-tool ACLs).
- A Postgres session store — sessions are transient (Redis + TTL), same as the
  user-MCP design.

## 4. Dependencies

- `@modelcontextprotocol/sdk` — the same version the SDK-adoption design pins
  (stable `1.x`, currently `1.29.0`). Aligning versions avoids two SDK majors in
  one build. (The adoption design also removes the unused `2.0.0-alpha.2`
  `@modelcontextprotocol/{server,node}` packages; that dependency swap is a shared
  prerequisite — whichever design lands first performs it.)
- Reuse existing `ioredis` (`REDIS_URL`) — same pattern as `server/utils/cache.ts`
  and `server/utils/events.ts`.
- Reuse the existing BullMQ queue registry (`server/workers/queues.ts`) and its
  `redis` connection.
- New env var `ADMIN_MCP_TOKEN` (required at boot when the admin MCP is enabled).
- One new Postgres migration for the `admin_mcp_invocations` audit table
  (hand-written `.sql` + journal entry — `db:generate` is broken; snapshots frozen
  at 0006).

## 5. Module layout

Nitro routes stay thin adapters; all SDK binding lives under
`server/utils/mcp/sdk/` and is **shared** with the future user-MCP migration.
Admin-specific pieces live under `server/utils/mcp/admin/`.

```
server/utils/mcp/sdk/                     # SHARED foundation (principal-parameterized)
  build-server.ts        # buildMcpServer({ principal, toolDefs, instructions }): McpServer
  session-manager.ts     # create / lookup / close transports; Redis session records + TTL
  redis-event-store.ts   # SDK EventStore over Redis (SSE resumability / Last-Event-ID)
  tool-wrapper.ts        # wrap(def, principal): validate(Zod) → authorize → run → audit → content
  principal.ts           # type Principal = AdminPrincipal | OAuthUserPrincipal

server/utils/mcp/admin/                   # admin server specifics
  auth.ts                # requireAdminMcpToken(header): constant-time env-token check
  tool-defs.ts           # name → { inputSchema(zod), outputSchema(zod), annotations, run, destructive }
  confirm-token.ts       # HMAC dry-run/confirm token: issue + verify (stateless)
  audit.ts               # admin_mcp_invocations repository (mirrors mcp/audit.ts)
  tools/
    schedules.ts         # admin_list_schedules, admin_trigger_schedule
    task-events.ts       # admin_query_task_events
    queues.ts            # admin_list_queues, admin_inspect_failed_jobs,
                         #   admin_retry_failed_jobs, admin_drain_queue
    stats.ts             # admin_get_stats, admin_list_users, admin_dataforseo_status

server/api/admin/mcp/
  index.post.ts          # JSON-RPC in → transport.handleRequest(req,res,body)
  index.get.ts           # SSE stream (server→client push) for an existing session
  index.delete.ts        # session teardown

server/db/migrations/postgres/00NN_admin_mcp_invocations.sql
```

Reused unchanged: `server/utils/worker-task-schedules.ts`,
`server/workers/queues.ts`, admin stats/metrics/users/dataforseo logic,
`server/utils/mcp/audit.ts` helpers (`stableJson`, `summarizeOutput`).

---

## 6. Auth

- **Static bearer token.** `ADMIN_MCP_TOKEN` read from env; if the admin MCP is
  enabled and the var is unset, the server throws at boot (fail-closed, same
  pattern as `GSC_TOKEN_ENC_KEY` in `gsc-oauth.ts`).
- `requireAdminMcpToken` extracts the `Authorization: Bearer …` header and does a
  **constant-time** compare against `ADMIN_MCP_TOKEN`. Runs on **every** POST /
  GET / DELETE (there is no token expiry; the check is cheap and per-request).
- On failure: HTTP `401` + `WWW-Authenticate: Bearer` **before** the transport is
  invoked. No JSON-RPC frame, no body leak.
- **Principal.** On success the request carries a synthetic
  `AdminPrincipal = { kind: "admin", subject: "admin" }`. The shared
  session-manager and tool-wrapper are written against the `Principal` union, so
  the same code serves the OAuth user principal later.

### Security notes

- The token grants full operator power (trigger crons, drain queues, reveal
  emails). It is a high-value secret: env-only, never logged, never returned in a
  tool response or audit row (only its presence/validity is used).
- The confirm-token HMAC (Section 8) is keyed on `ADMIN_MCP_TOKEN`; rotating the
  token invalidates outstanding confirm-tokens, which is acceptable.
- Consider IP allow-listing / not exposing `/api/admin/mcp` publicly at the proxy
  as defense-in-depth (documented in the plan; not enforced in app code).

## 7. Transport — stateful Streamable HTTP (mirrors user-MCP design)

- `StreamableHTTPServerTransport` with `sessionIdGenerator` enabled. `initialize`
  issues an `Mcp-Session-Id`; the client echoes it on every later request.
- Nitro adapters bridge h3 ↔ Node via `event.node.req` / `event.node.res`:
  - **POST** `/api/admin/mcp` — JSON-RPC requests / notifications.
  - **GET** `/api/admin/mcp` — long-lived SSE channel for server→client messages
    (progress on long triggers, notifications).
  - **DELETE** `/api/admin/mcp` — explicit session close.
- **Multi-instance:** sticky routing by `Mcp-Session-Id` at the reverse proxy
  (Coolify/Traefik); Redis session record `mcp:admin-session:{id} → { principal,
  ownerInstanceId, createdAt, lastSeenAt }` with sliding TTL; Redis EventStore for
  SSE resumability via `Last-Event-ID`. Mis-route (sticky miss) → `404` so the
  client reinitializes (no cross-instance relay in this cut).
- **Auth × session:** `requireAdminMcpToken` runs per request. The admin principal
  is bound into the session record at `initialize`; later requests re-verify the
  env token (no `sub` mismatch check is needed since there is a single principal).

> This is deliberately the same shape as the user-MCP SDK design so the
> `sdk/session-manager.ts` and `sdk/redis-event-store.ts` are literally the same
> modules both servers import. The Redis key prefix (`mcp:admin-session:` vs
> `mcp:session:`) is passed in by the caller.

## 8. Confirm-token (destructive-tool gating)

Mutating tools are two-phase:

1. **Dry-run** (default, no `confirmToken` arg): the tool computes and returns the
   impact without mutating — e.g. `{ scheduleId, willEnqueue: true, summary,
   confirmToken }`. It does **not** enqueue / retry / drain.
2. **Confirm** (`confirmToken` arg present): the tool verifies the token, then
   executes.

- **Token construction:** `HMAC-SHA256(ADMIN_MCP_TOKEN, stableJson({ tool,
  normalizedArgs, sessionId, minuteBucket }))`, base64url. `minuteBucket =
  floor(epochMinutes)`; verification accepts the current and previous bucket
  (~1–2 min validity). No server-side store — verification recomputes and
  constant-time compares against the current/previous bucket.
- `normalizedArgs` excludes `confirmToken` itself and is canonicalized via the
  existing `stableJson`.
- Binding to `sessionId` prevents a token minted in one session from executing in
  another; binding to `normalizedArgs` prevents reusing a token for a different
  target.
- Invalid/expired token → tool result `isError: true`, no mutation, audited as
  `status: "confirm_rejected"`.

> `Date.now()` is used only inside request handlers (allowed at runtime; forbidden
> only in Workflow scripts). Tests inject a clock.

## 9. Tools

All tools registered via `server.registerTool(name, { description, inputSchema,
outputSchema, annotations }, wrapped)`. Read tools carry `readOnlyHint: true`;
mutating tools carry `destructiveHint: true`. The wrapper (Section 10) enforces
confirm-token on tools flagged `destructive`.

### Schedules
- **`admin_list_schedules`** (read) — wraps `listWorkerTaskSchedulesWithLastRuns()`.
  Returns all schedule definitions with cron expression, next run, and last-run
  status / timestamp / error message.
- **`admin_trigger_schedule`** (destructive, confirm) — wraps
  `triggerWorkerTaskSchedule(id)`. Dry-run returns `{ scheduleId, willEnqueue,
  summary, confirmToken }`; confirm enqueues the job. Input: `scheduleId`
  (enum of `WorkerTaskScheduleId`), optional `confirmToken`.

### Logs / task events
- **`admin_query_task_events`** (read) — queries the `workerTaskEvents` table
  (same filters as `server/api/admin/worker-task-events.get.ts`: `taskName`,
  `eventType`, `status`, `source`, plus optional time window), paginated
  (`page`, `pageSize ≤ 100`). Returns rows incl. `errorMessage`, newest first.

### Queues (BullMQ)
- **`admin_list_queues`** (read) — iterates the `queues` registry; per queue
  `getJobCounts()` → waiting / active / completed / failed / delayed / paused.
  (Reuses the pattern already in `server/utils/metrics.ts:257`.)
- **`admin_inspect_failed_jobs`** (read) — `queue.getFailed(start, end)` for a
  named queue; returns `{ id, name, failedReason, attemptsMade, timestamp,
  data(summarized) }`. Input: `queueName` (enum), `start`, `end` (bounded range).
- **`admin_retry_failed_jobs`** (destructive, confirm) — retries failed jobs in a
  named queue, either by explicit `jobIds[]` or all-failed. Dry-run returns
  `{ queueName, count, confirmToken }`; confirm calls `job.retry()` per job.
- **`admin_drain_queue`** (destructive, confirm) — `queue.drain()` /
  `queue.clean(...)` for a named queue. Dry-run returns `{ queueName, count,
  confirmToken }`; confirm executes.

### Stats / users
- **`admin_get_stats`** (read) — aggregates existing admin `metrics` / `stats`
  logic: user/project counts, system health.
- **`admin_list_users`** (read) — paginated user list. **Emails masked by default**
  (`c***@gmail.com`). Full emails require `reveal_emails: true`, which is treated
  as a destructive-PII read and gated by the confirm-token pattern + audited as a
  reveal.
- **`admin_dataforseo_status`** (read) — DataForSEO account balance / usage via the
  existing admin DataForSEO console logic.

## 10. Tool wrapper (shared)

`sdk/tool-wrapper.ts` wraps each def uniformly:

1. **Validate** input against the tool's Zod `inputSchema` (SDK boundary —
   rejects malformed input before any logic runs).
2. **Confirm gate:** if `def.destructive` and no valid `confirmToken`, run the
   tool's dry-run branch and return `{ …impact, confirmToken }`.
3. **Run** the tool's `run({ input, principal })`.
4. **Shape output:** `{ content: [{ type: "text", text: JSON.stringify(result) }],
   structuredContent: result }` (avoids the `type:"json"` bug called out in the
   SDK-adoption design).
5. **Audit** (always, incl. errors): insert an `admin_mcp_invocations` row.
6. **Errors** thrown in a tool become a tool result with `isError: true` (or a
   JSON-RPC error frame) — never a Nitro error envelope, never a stack trace on
   the wire.

## 11. Audit

- New table `admin_mcp_invocations` mirroring `mcp_tool_invocations`:
  `id, principal ("admin"), session_id, tool_name, request_id, input_hash,
  output_summary, status, was_confirmed (bool), duration_ms, error_message,
  created_at`. No raw input/output stored (only `stableJson` hash + truncated
  summary via the existing `summarizeOutput`).
- **Statuses:** `ok`, `error`, `dry_run`, `confirm_rejected`.
- **Mutations additionally emit a `workerTaskEvents` row** with
  `source: "admin-mcp"` so operator-triggered actions appear in the existing ops
  timeline / `admin_query_task_events` alongside cron/worker events.
- The `ADMIN_MCP_TOKEN` and any `confirmToken` are never written to the audit.

## 12. Error handling

- Auth failure → HTTP `401` + `WWW-Authenticate` **before** the transport.
- Session mis-route → `404` (client reinitializes).
- Everything else → JSON-RPC error frame / tool result `isError: true`. No Nitro
  error envelope, no stack traces on the wire.

## 13. Testing

- **Auth:** valid token accepted; missing/wrong token → 401 + `WWW-Authenticate`;
  constant-time compare in place; boot throws when `ADMIN_MCP_TOKEN` unset.
- **Confirm-token:** dry-run returns a token and does not mutate; confirm with the
  token mutates; wrong-args / wrong-session / expired-bucket token rejected;
  rejection audited as `confirm_rejected`.
- **Tool wrapper:** content shape (`text` + `structuredContent`), Zod input
  rejection, audit emission on ok / error / dry_run.
- **Session lifecycle:** `initialize` issues `Mcp-Session-Id`; POST with a valid id
  routes; DELETE closes; mis-route returns 404; env-token re-checked per request.
- **Redis EventStore:** append + replay by `Last-Event-ID`.
- **Per tool** (underlying logic mocked, as existing MCP tool tests do): one
  representative call each — e.g. `admin_list_schedules` shape,
  `admin_trigger_schedule` enqueues on confirm, `admin_query_task_events` filters,
  `admin_list_queues` counts, `admin_retry_failed_jobs` retries on confirm,
  `admin_list_users` masks by default and reveals only on confirm.
- **E2E integration:** token → `initialize` → `tools/list` → dry-run
  `admin_trigger_schedule` → confirm → assert a job enqueued **and** a
  `workerTaskEvents` row with `source: "admin-mcp"`.

## 14. Risks

1. **Shared foundation lands before its second consumer.** `sdk/*` is designed for
   two principals but only exercised by one here. Mitigation: keep the `Principal`
   seam explicit and small; the user-MCP migration validates it.
2. **h3 ↔ Node bridge for long-lived GET SSE** — same integration seam as the
   user-MCP design; verify streaming/backpressure/teardown against a real dev
   request.
3. **Sticky routing dependency** for server→client push; mis-route 404 fallback
   must be exercised.
4. **ESM subpath imports** (`@modelcontextprotocol/sdk/server/*.js`) under
   Nuxt/Nitro — may need `build.transpile` / nitro externals config (shared with
   the SDK-adoption design).
5. **Token blast radius** — a single static token unlocks destructive ops.
   Mitigations: confirm-token on mutations, full audit, proxy-level exposure
   limits, rotation invalidates confirm-tokens.

## 15. Build sequence (high level; detailed steps in the implementation plan)

1. Dependency alignment (pin `@modelcontextprotocol/sdk` 1.x; SDK ESM build
   config) — coordinate with the SDK-adoption design so it happens once.
2. `sdk/principal.ts`, `sdk/tool-wrapper.ts` (Zod validate + confirm gate + audit
   + content/error shaping). Unit-test the wrapper.
3. `sdk/redis-event-store.ts` + `sdk/session-manager.ts` (Redis session records +
   TTL, prefix-parameterized).
4. `admin/auth.ts`, `admin/confirm-token.ts`, `admin/audit.ts` + the
   `admin_mcp_invocations` migration.
5. `admin/tool-defs.ts` + `admin/tools/*` wrapping existing schedule / queue /
   task-event / stats logic.
6. `sdk/build-server.ts`; Nitro POST/GET/DELETE adapters over the session manager;
   per-request auth.
7. Tests: wrapper, confirm-token, session lifecycle, EventStore, per-tool, E2E.
8. Docs: `ADMIN_MCP_TOKEN` setup, proxy sticky-routing + exposure notes, client
   connection instructions.
