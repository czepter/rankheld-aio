# MCP OAuth Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rankheld exposes a protected remote MCP server that Claude Code and Codex can use to read project context, analyze performance data, create performance annotations, and persist project-specific agent context.

**Architecture:** Implement the MCP server inside the existing Nuxt/Nitro app as a Streamable HTTP resource server at `/api/mcp`. Rankheld also acts as the OAuth authorization server for MCP clients, using existing Better Auth sessions only for browser login and consent while issuing separate MCP bearer tokens. Existing `performance_annotations` remain the single write model for annotations and measures.

**Tech Stack:** Nuxt 4 + Nitro/h3, TypeScript, Drizzle ORM, Postgres 16/TimescaleDB, Better Auth session lookup, `jose` for JWT/JWKS, Zod 4, Vitest, MCP TypeScript SDK packages after the Phase 0 compatibility spike.

Stand: 2026-06-12

---

## Current Repo Baseline

The repo already contains the core surfaces this plan should build on:

| Area           | Existing files                                                                                           | Current state                                                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App auth       | `server/utils/auth.ts`, `server/api/auth/[...all].ts`                                                    | Better Auth email/password sessions with `user.id` as TEXT.                                                                                                               |
| GSC OAuth      | `server/api/gsc/oauth-start.get.ts`, `server/api/gsc/oauth-callback.get.ts`, `server/utils/gsc-oauth.ts` | Google OAuth is a downstream data-source OAuth flow. MCP must not reuse or pass through these tokens.                                                                     |
| Domain schema  | `server/db/schema.postgres.ts`                                                                           | `projects`, `gsc_connections`, `project_gsc_properties`, GSC raw tables, CWV/page tables, `sync_events`, `worker_task_events`, and `performance_annotations` are present. |
| Annotation API | `server/api/projects/[cuid]/annotations.get.ts`, `server/api/projects/[cuid]/annotations.post.ts`        | Existing UI-facing annotations write to `performance_annotations` with keyword/page link tables.                                                                          |
| Rate limiting  | `server/utils/rate-limiter.ts`                                                                           | Reusable in production hardening for per-user/client/tool limits.                                                                                                         |
| Tests          | `server/utils/__tests__`, `server/api/**/__tests__`, `app/**.test.ts`                                    | Vitest is the primary test runner.                                                                                                                                        |

Important consequence: the MCP plan starts from an implemented Rankheld backend, not from a greenfield API. Do not introduce parallel action tables such as `project_actions`.

## External Requirements Snapshot

Use the 2025-06-18 MCP Authorization specification as the normative baseline for HTTP MCP authorization:

- HTTP MCP servers that support auth must expose OAuth Protected Resource Metadata and point clients to the authorization server.
- Unauthorized MCP responses must use `WWW-Authenticate` with a protected-resource metadata URL.
- Clients send `Authorization: Bearer <access-token>` on every HTTP request; tokens must not appear in query strings.
- OAuth requests use Resource Indicators; Rankheld validates the token audience/resource against the canonical MCP URI.
- Rankheld must reject token passthrough. Google Search Console access continues through stored Rankheld GSC connections.

Client assumptions for implementation:

- Claude Code supports HTTP/SSE MCP transports, OAuth, fixed callback ports, Dynamic Client Registration, and preconfigured `client_id`/`client_secret`.
- Codex supports Streamable HTTP MCP servers, bearer-token env fallback, OAuth login via `codex mcp login`, optional `scopes`, optional `oauth_resource`, and top-level MCP OAuth callback overrides.
- The first supported remote clients are Claude Code and Codex CLI/IDE. Claude Desktop, ChatGPT connectors, and generic API clients are compatibility follow-ups, not Phase 1 blockers.

References:

- MCP Authorization: <https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization>
- MCP TypeScript SDK: <https://github.com/modelcontextprotocol/typescript-sdk>
- Claude Code MCP: <https://docs.anthropic.com/en/docs/claude-code/mcp>
- Codex MCP config reference: <https://developers.openai.com/codex/config-reference>

## Decisions

| Decision               | Chosen path                                                                                  | Reason                                                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime placement      | In-app Nitro routes, not a separate service                                                  | Reuses auth, DB, runtime config, deployment, and project authorization.                                                                            |
| OAuth ownership        | Rankheld-owned MCP OAuth tables and endpoints                                                | Better Auth remains the app session authority; MCP bearer tokens need resource-bound claims, scopes, refresh rotation, consent, and audit state.   |
| MCP endpoint           | `/api/mcp` for GET and POST Streamable HTTP                                                  | Keeps client config simple and matches Codex/Claude remote MCP expectations.                                                                       |
| Protected resource URI | `runtimeConfig.public.betterAuthUrl + "/api/mcp"` with lowercase scheme/host and no fragment | One canonical resource value for metadata, `resource` request parameters, and JWT `aud`; falls back to `BETTER_AUTH_URL` in server-only utilities. |
| Annotation model       | Extend `performance_annotations` minimally                                                   | Measures are annotations with metadata, not a second action domain.                                                                                |
| Context model          | Add `mcp_project_contexts`                                                                   | Agent-authored project constraints need their own lifecycle without altering generated analysis context.                                           |
| Tool audit             | Add `mcp_tool_invocations`                                                                   | Security and debugging need durable summaries without logging full sensitive payloads.                                                             |
| Client registration    | Support DCR and manual seeded clients                                                        | DCR gives Claude/Codex the smooth path; manual clients cover fixed redirect URI and early-client gaps.                                             |

## Target Route Map

| Route                                         | File                                                          | Purpose                                                                    |
| --------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /.well-known/oauth-protected-resource`   | `server/routes/.well-known/oauth-protected-resource.get.ts`   | RFC 9728 protected resource metadata for `/api/mcp`.                       |
| `GET /.well-known/oauth-authorization-server` | `server/routes/.well-known/oauth-authorization-server.get.ts` | RFC 8414 authorization server metadata.                                    |
| `GET /api/oauth/authorize`                    | `server/api/oauth/authorize.get.ts`                           | Authorization-code + PKCE browser flow using existing Better Auth session. |
| `POST /api/oauth/token`                       | `server/api/oauth/token.post.ts`                              | Code exchange and refresh-token rotation.                                  |
| `POST /api/oauth/register`                    | `server/api/oauth/register.post.ts`                           | Dynamic Client Registration for public MCP clients.                        |
| `POST /api/oauth/revoke`                      | `server/api/oauth/revoke.post.ts`                             | Refresh-token revocation.                                                  |
| `GET /api/mcp`                                | `server/api/mcp/index.get.ts`                                 | Streamable HTTP GET/SSE side when the selected SDK transport requires it.  |
| `POST /api/mcp`                               | `server/api/mcp/index.post.ts`                                | Streamable HTTP JSON-RPC request handling.                                 |

## Data Model

### New OAuth and MCP Tables

Add these tables to `server/db/schema.postgres.ts` and a migration after the current highest migration:

```text
mcp_oauth_clients
mcp_oauth_authorization_codes
mcp_oauth_refresh_tokens
mcp_oauth_consents
mcp_tool_invocations
mcp_project_contexts
```

Required columns:

| Table                           | Columns                                                                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp_oauth_clients`             | `id`, `cuid`, `client_id`, `client_secret_hash`, `client_name`, `redirect_uris` JSON, `grant_types` text array, `response_types` text array, `scope` text, `token_endpoint_auth_method`, `created_by_user_id`, `created_at`, `updated_at`, `revoked_at` |
| `mcp_oauth_authorization_codes` | `id`, `code_hash`, `client_id`, `user_id`, `redirect_uri`, `code_challenge`, `code_challenge_method`, `resource`, `scope`, `consent_id`, `expires_at`, `used_at`, `created_at`                                                                          |
| `mcp_oauth_refresh_tokens`      | `id`, `token_hash`, `family_id`, `client_id`, `user_id`, `resource`, `scope`, `expires_at`, `rotated_at`, `revoked_at`, `created_at`                                                                                                                    |
| `mcp_oauth_consents`            | `id`, `client_id`, `user_id`, `resource`, `scope`, `created_at`, `revoked_at`, unique active consent per `(client_id, user_id, resource)`                                                                                                               |
| `mcp_tool_invocations`          | `id`, `cuid`, `user_id`, `client_id`, `tool_name`, `project_id`, `request_id`, `scopes`, `status`, `duration_ms`, `input_hash`, `output_summary`, `error_message`, `created_at`                                                                         |
| `mcp_project_contexts`          | `id`, `cuid`, `project_id`, `user_id`, `context_key`, `content`, `content_type`, `visibility`, `source_client_id`, `created_at`, `updated_at`                                                                                                           |

### Extend `performance_annotations`

`performance_annotations` currently has `date` and `note` only, plus keyword/page link tables. Add optional measure metadata:

| Column                 | Type           | Values                                                                 |
| ---------------------- | -------------- | ---------------------------------------------------------------------- |
| `kind`                 | text           | `note`, `measure`, `incident`, `experiment`; default `note`.           |
| `status`               | text nullable  | `suggested`, `planned`, `in_progress`, `done`, `dismissed`.            |
| `priority`             | text nullable  | `low`, `medium`, `high`, `critical`.                                   |
| `evidence`             | jsonb nullable | Metrics, date range, affected URLs/queries, and summarized tool input. |
| `created_by_client_id` | text nullable  | MCP OAuth client ID that created the row.                              |

Existing `performance_annotation_keywords` and `performance_annotation_pages` remain the target mapping tables.

## Token and Scope Design

Access tokens are signed JWTs with short lifetimes. Refresh tokens are opaque, random values stored only as hashes and rotated on every refresh.

Access token claims:

| Claim         | Value                                  |
| ------------- | -------------------------------------- |
| `iss`         | Rankheld canonical app URL.            |
| `sub`         | Better Auth `user.id`.                 |
| `aud`         | Canonical MCP resource URI.            |
| `scope`       | Space-separated granted MCP scopes.    |
| `client_id`   | Registered MCP client ID.              |
| `jti`         | Unique token ID for audit correlation. |
| `iat` / `exp` | Issued-at and expiry.                  |

Scopes:

| Scope                       | Purpose                                             |
| --------------------------- | --------------------------------------------------- |
| `rankheld:project:read`     | List projects and read compact project metadata.    |
| `rankheld:analysis:read`    | Read GSC/CWV/sitemap/sync/worker analysis packages. |
| `rankheld:annotation:write` | Create and update `performance_annotations`.        |
| `rankheld:context:write`    | Create and update `mcp_project_contexts`.           |
| `offline_access`            | Issue refresh tokens.                               |

## MCP Tools

### Read Tools

| Tool                               | Scope                    | Input                                                                    | Output                                                                                               |
| ---------------------------------- | ------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `rankheld_list_projects`           | `rankheld:project:read`  | `{ limit?: number, cursor?: string }`                                    | Project CUIDs, names, root URLs, sync status, capability flags.                                      |
| `rankheld_get_project_context`     | `rankheld:project:read`  | `{ project_cuid: string }`                                               | Domain, root URL, GSC property, latest syncs, available metric ranges, stored agent context summary. |
| `rankheld_analyze_performance`     | `rankheld:analysis:read` | Project CUID, date range, optional focus: queries, pages, cwv, or mixed. | Winners/losers, query-page correlations, CWV signals, data freshness notes.                          |
| `rankheld_list_sync_events`        | `rankheld:analysis:read` | `{ project_cuid: string, limit?: number, cursor?: string }`              | Paged `sync_events` and related worker status summaries.                                             |
| `rankheld_get_annotation_timeline` | `rankheld:analysis:read` | `{ project_cuid: string, date_range: { from: string, to: string } }`     | Existing annotations and linked keywords/pages.                                                      |
| `rankheld_get_measure_board`       | `rankheld:analysis:read` | `{ project_cuid: string, status?: string[], priority?: string[] }`       | Measure annotations grouped by status, priority, and target.                                         |

### Write Tools

| Tool                           | Scope                       | Input                                                                                              | Safety rule                                                                                          |
| ------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `rankheld_create_annotation`   | `rankheld:annotation:write` | Date, note, optional `kind`, `status`, `priority`, `evidence`, keywords, pages, `idempotency_key`. | Project must belong to `token.sub`; Zod validation; idempotency key required for `kind = "measure"`. |
| `rankheld_update_annotation`   | `rankheld:annotation:write` | Annotation CUID, mutable note/status/priority/evidence/targets, `idempotency_key`.                 | Annotation project and user must match token user; no cross-project target links.                    |
| `rankheld_set_project_context` | `rankheld:context:write`    | Project CUID, context key, content, content type, replacement mode.                                | Max 32 KB per context row; reject secret-like keys and values; project must belong to token user.    |

Every tool response should include `request_id`, `data_freshness`, and a compact `warnings` array when data is partial.

## Context Assembly

Analysis tools compose context deterministically:

1. Identity context: user ID, client ID, granted scopes, locale.
2. Project context: project CUID, root URL, GSC property, project capabilities.
3. Metric context: requested date range, top queries/pages, CWV distribution, sitemap deltas.
4. Operational context: recent `sync_events`, `worker_task_events`, active sync jobs.
5. Persisted agent context: `mcp_project_contexts` rows for the project and user.
6. Safety context: allowed write tools, idempotency requirements, output limits.

`rankheld_set_project_context` only mutates persisted agent context. Generated metric and safety context stays server-derived.

## Security Rules

- Serve public MCP/OAuth endpoints only over HTTPS outside local development.
- Validate bearer token signature, expiry, issuer, audience/resource, client, refresh-token family state, and scopes before tool dispatch.
- Return 401 with `WWW-Authenticate` for missing/invalid tokens; return 403 for valid tokens with insufficient scope or project access.
- Validate every project lookup with `projects.userId = token.sub`.
- Never pass MCP access tokens to Google or any downstream API.
- Never log full access tokens, refresh tokens, authorization codes, tool inputs, or tool outputs.
- Hash authorization codes, refresh tokens, idempotency keys, and large tool inputs before persistence.
- Cap read tool date ranges and result sizes.
- Require exact redirect URI matches.
- Use PKCE for public clients.
- Rotate refresh tokens and revoke the token family on reuse detection.

## Implementation Tasks

### Task 0: SDK and Nitro Compatibility Spike

**Files:**

- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Create: `server/utils/mcp/spike-notes.md`
- Create: `server/utils/mcp/__tests__/metadata.test.ts`
- Do not commit throwaway runtime prototypes.

- [ ] **Step 1: Inspect SDK package exports**

Run:

```bash
rtk pnpm view @modelcontextprotocol/server version
rtk pnpm view @modelcontextprotocol/node version
rtk pnpm view @modelcontextprotocol/express version
```

Expected: packages resolve from npm. Record package names and versions in `server/utils/mcp/spike-notes.md`.

- [ ] **Step 2: Add direct dependencies**

Run:

```bash
rtk pnpm add @modelcontextprotocol/server @modelcontextprotocol/node jose
```

Expected: `package.json` contains direct MCP SDK and `jose` dependencies; `pnpm-lock.yaml` updates.

- [ ] **Step 3: Decide transport integration**

Create `server/utils/mcp/spike-notes.md` with:

```markdown
# MCP SDK Spike Notes

Decision: Use the MCP TypeScript SDK packages that expose `McpServer` and a Node/HTTP Streamable HTTP transport if they can be adapted to h3 event request/response objects. If the transport requires raw Node `IncomingMessage`/`ServerResponse`, keep Nitro routes as thin adapters and isolate SDK binding in `server/utils/mcp/server.ts`.

Rejected: separate Express service. It violates the in-app deployment decision and adds another runtime.

Verification:

- Package versions checked with `pnpm view`.
- Nitro adapter shape checked against h3 event node request/response.
```

- [ ] **Step 4: Add metadata unit tests first**

Create `server/utils/mcp/__tests__/metadata.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  buildMcpAuthorizationServerMetadata,
  buildMcpProtectedResourceMetadata,
} from "../metadata";

describe("MCP OAuth metadata", () => {
  it("uses one canonical MCP resource URI across protected resource metadata", () => {
    const metadata = buildMcpProtectedResourceMetadata(
      "https://rankheld.example.com",
    );
    expect(metadata.resource).toBe("https://rankheld.example.com/api/mcp");
    expect(metadata.authorization_servers).toEqual([
      "https://rankheld.example.com",
    ]);
  });

  it("publishes authorization endpoints and supported scopes", () => {
    const metadata = buildMcpAuthorizationServerMetadata(
      "https://rankheld.example.com",
    );
    expect(metadata.authorization_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/authorize",
    );
    expect(metadata.token_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/token",
    );
    expect(metadata.registration_endpoint).toBe(
      "https://rankheld.example.com/api/oauth/register",
    );
    expect(metadata.scopes_supported).toContain("rankheld:project:read");
  });
});
```

Run:

```bash
rtk pnpm test server/utils/mcp/__tests__/metadata.test.ts
```

Expected: fails because `server/utils/mcp/metadata.ts` does not exist.

### Task 1: OAuth Metadata and Discovery

**Files:**

- Create: `server/utils/mcp/metadata.ts`
- Create: `server/routes/.well-known/oauth-protected-resource.get.ts`
- Create: `server/routes/.well-known/oauth-authorization-server.get.ts`
- Test: `server/utils/mcp/__tests__/metadata.test.ts`

- [ ] **Step 1: Implement metadata builders**

Create `server/utils/mcp/metadata.ts`:

```ts
const MCP_SCOPES = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "offline_access",
] as const;

export function canonicalMcpResource(baseUrl: string) {
  const url = new URL("/api/mcp", baseUrl);
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";
  return url.toString();
}

export function buildMcpProtectedResourceMetadata(baseUrl: string) {
  const issuer = new URL(baseUrl).origin;
  return {
    resource: canonicalMcpResource(baseUrl),
    authorization_servers: [issuer],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ["header"],
  };
}

export function buildMcpAuthorizationServerMetadata(baseUrl: string) {
  const issuer = new URL(baseUrl).origin;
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
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: MCP_SCOPES,
  };
}
```

- [ ] **Step 2: Expose well-known routes**

Each route reads `useRuntimeConfig().public.betterAuthUrl` when available, falling back to `BETTER_AUTH_URL`.

Run:

```bash
rtk pnpm test server/utils/mcp/__tests__/metadata.test.ts
```

Expected: metadata tests pass.

### Task 2: MCP OAuth Schema

**Files:**

- Modify: `server/db/schema.postgres.ts`
- Create: `server/db/migrations/postgres/0021_mcp_oauth.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`
- Test: `server/db/schema.postgres.ts` typecheck through `nuxi typecheck`

- [ ] **Step 1: Add Drizzle tables**

Add the six tables listed in "Data Model" with indexes on:

- `mcp_oauth_clients.client_id`
- `mcp_oauth_authorization_codes.code_hash`
- `mcp_oauth_refresh_tokens.token_hash`
- `mcp_oauth_refresh_tokens.family_id`
- `mcp_tool_invocations.user_id, created_at`
- `mcp_tool_invocations.client_id, created_at`
- `mcp_project_contexts.project_id, user_id, context_key`

- [ ] **Step 2: Add performance annotation columns**

Extend `performanceAnnotations` with `kind`, `status`, `priority`, `evidence`, and `createdByClientId` using nullable/default-compatible columns so existing annotation rows remain valid.

- [ ] **Step 3: Write SQL migration**

Create `0021_mcp_oauth.sql` with the new tables, indexes, and annotation column additions. Use `ON DELETE CASCADE` for user/project-owned MCP state and preserve existing annotation rows.

- [ ] **Step 4: Verify schema**

Run:

```bash
rtk pnpm exec nuxi typecheck
```

Expected: typecheck exits 0.

### Task 3: OAuth Token Utilities

**Files:**

- Create: `server/utils/mcp/token.ts`
- Create: `server/utils/mcp/scope.ts`
- Create: `server/utils/mcp/crypto.ts`
- Create: `server/utils/mcp/__tests__/token.test.ts`
- Create: `server/utils/mcp/__tests__/scope.test.ts`

- [ ] **Step 1: Test PKCE and token hashing**

Add tests proving:

- S256 PKCE verifier matches a stored challenge.
- Plain PKCE is rejected.
- Token hashes are deterministic for lookup and do not expose token material.

- [ ] **Step 2: Test JWT validation**

Add tests proving:

- Correct `iss`, `aud`, `scope`, and `exp` validates.
- Wrong audience fails.
- Expired token fails.
- Missing scope fails through `requireMcpScope`.

- [ ] **Step 3: Implement utilities**

Implement:

- `createOpaqueToken(bytes = 32)`
- `hashToken(value: string)`
- `verifyPkceS256(verifier: string, challenge: string)`
- `signMcpAccessToken(payload)`
- `verifyMcpAccessToken(token, expectedResource)`
- `parseScopes(scope: string)`
- `hasScope(scopes, requiredScope)`
- `requireMcpScope(scopes, requiredScope)`

- [ ] **Step 4: Run focused tests**

```bash
rtk pnpm test server/utils/mcp/__tests__/token.test.ts server/utils/mcp/__tests__/scope.test.ts
```

Expected: tests pass.

### Task 4: OAuth Endpoints

**Files:**

- Create: `server/api/oauth/register.post.ts`
- Create: `server/api/oauth/authorize.get.ts`
- Create: `server/api/oauth/token.post.ts`
- Create: `server/api/oauth/revoke.post.ts`
- Create: `server/api/oauth/jwks.get.ts`
- Create: `server/api/oauth/__tests__/register.test.ts`
- Create: `server/api/oauth/__tests__/token.test.ts`

- [ ] **Step 1: Register client tests**

Cover:

- DCR accepts HTTPS redirect URIs and localhost callback URIs.
- DCR rejects wildcard redirect URIs.
- Manual confidential clients can be seeded later by inserting `client_secret_hash`.

- [ ] **Step 2: Token flow tests**

Cover:

- Authorization code can be exchanged once.
- Redirect URI must match exactly.
- `resource` must match `/api/mcp`.
- Refresh token rotation revokes the previous token.
- Reuse of a rotated refresh token revokes the token family.

- [ ] **Step 3: Implement endpoints**

Use existing Better Auth session lookup in `authorize.get.ts`. If no session exists, redirect to login with a safe return URL. If session exists and consent is missing, render a minimal consent response or reuse the app shell route selected during implementation.

- [ ] **Step 4: Run endpoint tests**

```bash
rtk pnpm test server/api/oauth/__tests__/register.test.ts server/api/oauth/__tests__/token.test.ts
```

Expected: tests pass.

### Task 5: MCP Server Skeleton

**Files:**

- Create: `server/utils/mcp/server.ts`
- Create: `server/utils/mcp/auth.ts`
- Create: `server/utils/mcp/audit.ts`
- Create: `server/api/mcp/index.get.ts`
- Create: `server/api/mcp/index.post.ts`
- Create: `server/api/mcp/__tests__/auth.test.ts`
- Create: `server/api/mcp/__tests__/tools-list.test.ts`

- [ ] **Step 1: Auth gate tests**

Cover:

- Missing bearer token returns 401 and includes `WWW-Authenticate`.
- Invalid token returns 401.
- Valid token with missing scope returns 403 for a scoped tool.
- Valid token can call MCP `tools/list`.

- [ ] **Step 2: Implement `requireMcpBearerAuth`**

Parse the `Authorization` header, validate JWT, load client state, and return `{ userId, clientId, scopes, resource, tokenId }`.

- [ ] **Step 3: Implement MCP server factory**

Register the server with stable `name`, `version`, and `instructions`. Keep the first 512 instruction characters self-contained:

```text
Use Rankheld MCP tools only for the authenticated user's projects. Read tools return compact SEO/GSC/CWV context. Write tools may create or update performance annotations and project agent context only when the token has the matching scope. Never request secrets in tool input.
```

- [ ] **Step 4: Implement route adapters**

Connect GET/POST h3 events to the selected MCP Streamable HTTP transport. Keep SDK-specific code isolated in `server/utils/mcp/server.ts`.

- [ ] **Step 5: Run focused tests**

```bash
rtk pnpm test server/api/mcp/__tests__/auth.test.ts server/api/mcp/__tests__/tools-list.test.ts
```

Expected: tests pass.

### Task 6: Read Tools

**Files:**

- Create: `server/utils/mcp/tools/projects.ts`
- Create: `server/utils/mcp/tools/performance.ts`
- Create: `server/utils/mcp/tools/sync-events.ts`
- Create: `server/utils/mcp/tools/annotations.ts`
- Create: `server/utils/mcp/tools/__tests__/projects.test.ts`
- Create: `server/utils/mcp/tools/__tests__/performance.test.ts`
- Create: `server/utils/mcp/tools/__tests__/sync-events.test.ts`

- [ ] **Step 1: Write read-tool tests**

Cover owner scoping, limit clamping, date-range clamping, empty-project responses, and response shape stability.

- [ ] **Step 2: Implement `rankheld_list_projects`**

Query `projects` by `userId`, return CUIDs only externally, and include sync status from `project_gsc_properties`/`sync_jobs`.

- [ ] **Step 3: Implement `rankheld_get_project_context`**

Compose project, GSC, CWV, sync, and persisted context summaries.

- [ ] **Step 4: Implement `rankheld_analyze_performance`**

Use existing GSC/CWV/page utilities where possible. Hard-cap date ranges and top-N rows.

- [ ] **Step 5: Implement timeline and sync tools**

Read from `sync_events`, `worker_task_events`, and `performance_annotations`.

- [ ] **Step 6: Run read-tool tests**

```bash
rtk pnpm test server/utils/mcp/tools/__tests__/projects.test.ts server/utils/mcp/tools/__tests__/performance.test.ts server/utils/mcp/tools/__tests__/sync-events.test.ts
```

Expected: tests pass.

### Task 7: Write Tools and Annotation Reuse

**Files:**

- Create: `server/utils/mcp/tools/write-annotations.ts`
- Create: `server/utils/mcp/tools/project-context.ts`
- Create: `server/utils/mcp/tools/__tests__/write-annotations.test.ts`
- Create: `server/utils/mcp/tools/__tests__/project-context.test.ts`
- Modify: `server/api/projects/[cuid]/annotations.get.ts`
- Modify: `server/api/projects/[cuid]/annotations.post.ts`

- [ ] **Step 1: Write annotation tool tests**

Cover:

- Measures are stored in `performance_annotations` with `kind = "measure"`.
- Keywords/pages are written to existing link tables.
- Foreign project CUID fails.
- Missing idempotency key for measures fails.
- Repeated idempotency key returns the first created annotation.

- [ ] **Step 2: Implement annotation writes**

Create shared insertion/update helpers so MCP and UI annotation routes do not diverge.

- [ ] **Step 3: Write project context tests**

Cover:

- Context content over 32 KB fails.
- Secret-like content fails.
- Same `(project_id, user_id, context_key)` replaces existing content.
- Foreign project CUID fails.

- [ ] **Step 4: Implement project context writes**

Persist context in `mcp_project_contexts` and include `source_client_id`.

- [ ] **Step 5: Run write-tool tests**

```bash
rtk pnpm test server/utils/mcp/tools/__tests__/write-annotations.test.ts server/utils/mcp/tools/__tests__/project-context.test.ts
```

Expected: tests pass.

### Task 8: Audit, Rate Limits, and Operational Docs

**Files:**

- Modify: `server/utils/mcp/audit.ts`
- Modify: `server/utils/rate-limiter.ts` only if the existing API cannot express per-client/tool limits.
- Create: `docs/architecture/mcp-runbook.md`
- Create: `docs/architecture/mcp-client-setup.md`
- Create: `server/utils/mcp/__tests__/audit.test.ts`

- [ ] **Step 1: Test audit summaries**

Prove audit rows store `input_hash` and `output_summary`, not full payloads.

- [ ] **Step 2: Add rate limits**

Apply conservative defaults:

- `tools/list`: 60/min per user/client.
- Read tools: 30/min per user/client/tool.
- Write tools: 10/min per user/client/tool.

- [ ] **Step 3: Write runbook**

`docs/architecture/mcp-runbook.md` must include client registration, revoke, refresh-token family revocation, key rotation, and incident response.

- [ ] **Step 4: Write client setup docs**

`docs/architecture/mcp-client-setup.md` must include:

```bash
claude mcp add --transport http --callback-port 8080 rankheld https://rankheld.example.com/api/mcp
```

```toml
mcp_oauth_callback_port = 5555

[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
oauth_resource = "https://rankheld.example.com/api/mcp"
scopes = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "offline_access",
]
```

Bearer fallback for short-lived test tokens:

```toml
[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
bearer_token_env_var = "RANKHELD_MCP_TOKEN"
```

Custom Streamable HTTP form options:

| Field                             | Value                                                   |
| --------------------------------- | ------------------------------------------------------- |
| Name                              | `rankheld`                                              |
| Transport                         | `Streamable HTTP`                                       |
| URL                               | `https://rankheld.example.com/api/mcp`                  |
| Bearer token environment variable | `RANKHELD_MCP_TOKEN`                                    |
| Header                            | Leave empty unless the client requires a static header. |
| Environment header                | `Authorization` / `Bearer ${RANKHELD_MCP_TOKEN}`        |

- [ ] **Step 5: Run audit tests**

```bash
rtk pnpm test server/utils/mcp/__tests__/audit.test.ts
```

Expected: tests pass.

### Task 9: Final Verification

**Files:**

- All files changed in Tasks 0-8.

- [ ] **Step 1: Run focused MCP tests**

```bash
rtk pnpm test server/utils/mcp server/api/oauth server/api/mcp
```

Expected: all focused MCP tests pass.

- [ ] **Step 2: Run related regression tests**

```bash
rtk pnpm test server/utils/__tests__/gsc-oauth.test.ts server/api/projects/__tests__/overview.test.ts app/utils/__tests__/project-performance-chart.test.ts
```

Expected: existing GSC and performance annotation behavior remains unchanged.

- [ ] **Step 3: Run typecheck**

```bash
rtk pnpm exec nuxi typecheck
```

Expected: typecheck exits 0.

- [ ] **Step 4: Manual client verification against a user-started service**

Do not start app, worker, Docker, or temporary dev servers from an agent session. Ask the user to start the app in the normal project environment, then verify against the already-running service:

```bash
rtk codex mcp login rankheld
rtk claude mcp get rankheld
```

Expected: both clients can authenticate and call `tools/list`.

## Rollout Gates

| Gate             | Requirement                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------- |
| Phase 0 complete | SDK binding path documented; metadata tests passing.                                        |
| Phase 1 complete | OAuth metadata, DCR, code flow, refresh rotation, JWKS, and auth tests passing.             |
| Phase 2 complete | `tools/list` and read tools work with bearer auth and audit rows.                           |
| Phase 3 complete | Annotation and context write tools pass owner, scope, idempotency, and payload-limit tests. |
| Phase 4 complete | Claude Code and Codex client docs verified against an already-running staging service.      |
| Phase 5 complete | Runbook, revoke path, rate limits, metrics, and incident steps are documented.              |

## Non-Goals

- No separate MCP container or Express-only service.
- No `project_actions` or parallel action-target tables.
- No Google token passthrough.
- No broad organization/team authorization in this plan; project access remains `projects.userId = token.sub`.
- No background agent execution. MCP tools only serve explicit client calls.
