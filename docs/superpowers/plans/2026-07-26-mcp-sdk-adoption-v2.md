# MCP SDK Adoption (v2 — build on existing infra) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.
>
> **Supersedes** `2026-07-26-mcp-sdk-adoption.md` (v1). v1 was written greenfield; the repo already contains a tested, post-final-review SDK stack in `server/utils/mcp/sdk/` (built Jul 24 for the **admin** MCP). This v2 REUSES that infra and only adds the OAuth-user side + route wiring. Do NOT recreate `build-server.ts`, `session-manager.ts`, `redis-event-store.ts`, `tool-wrapper.ts`, or `principal.ts`.

**Goal:** Serve the OAuth-user MCP (`/api/mcp`) through the existing SDK infra: a user tool registry, stateful session-wired routes, prompts/resources/completions/progress, and removal of the hand-rolled `handleMcpJsonRpc`.

**Architecture:** Reuse `sdk/{tool-wrapper,build-server,session-manager,redis-event-store,principal}`. Add a user tool registry (`server/utils/mcp/user/`) mirroring `server/utils/mcp/admin/`, a user audit adapter, and a user server builder. Wire `/api/mcp` POST/GET/DELETE to `McpSessionManager`, deriving an `OAuthUserPrincipal` from the existing `requireMcpBearerAuth`. Custom OAuth is untouched.

**Tech Stack:** Nuxt/Nitro/h3, `@modelcontextprotocol/sdk@1.29`, Zod, ioredis (`REDIS_URL`), Drizzle (unchanged repositories), Vitest.

## Global Constraints

- REUSE the existing `sdk/` infra. Never recreate `ToolDef`, `wrapTool`, `buildMcpServer`, `McpSessionManager`, `createRedisEventStore`, `Principal`.
- Reuse existing tool business logic in `server/utils/mcp/tools/*` via `createRankheldMcpToolHandlers()` — do not reimplement queries.
- Custom OAuth (`server/utils/mcp/{oauth,auth,token,scope,metadata,oauth-store}.ts`, `server/api/oauth/*`, `server/routes/.well-known/*`) is OUT OF SCOPE.
- No DB migration. Reuse the existing `mcpToolInvocations` table for user audit (via `server/utils/mcp/audit.ts` helpers). Do NOT write user rows into `adminMcpInvocations`.
- MCP content items are `text` only (never `type:"json"`); tool errors return `{ isError: true }`; wire errors are JSON-RPC frames (all already handled by `wrapTool`).
- A 401 keeps returning `WWW-Authenticate: Bearer resource_metadata="…"` (from `requireMcpBearerAuth`, unchanged).
- Any change to a SHARED file (`sdk/build-server.ts`, `sdk/tool-wrapper.ts`) MUST keep the admin MCP working: run `npx vitest run server/utils/mcp/sdk server/utils/mcp/admin` and keep it green.
- Reference the actual signatures (verbatim, from the repo as of this plan):
  - `ToolDef<I> = { name; description; inputSchema: z.ZodType<I>; outputSchema: z.ZodTypeAny; destructive: boolean; annotations?: Record<string,unknown>; run(args: { input: I; ctx: ToolRunContext }): Promise<unknown> }`
  - `ToolRunContext = { principal: Principal; sessionId: string | null; requestId: string; secret: string; nowMs: () => number }`
  - `Principal = { kind: "admin"; subject: "admin" } | { kind: "user"; userId: string; clientId: string; scopes: string[] }`
  - `buildMcpServer(args: { instructions; toolDefs: ToolDef<any>[]; sessionId: string; makeCtx: (extra: { requestId: string; sessionId: string }) => ToolRunContext; audit: AdminMcpAuditRepository; _serverFactory?; })` — currently hardcodes server name `rankheld-admin-mcp`.
  - `AdminMcpAuditRepository = { insert(input: { sessionId: string|null; toolName: string; requestId: string; input: unknown; output?: unknown; status: "ok"|"error"|"dry_run"|"confirm_rejected"; wasConfirmed: boolean; durationMs?: number|null; errorMessage?: string|null }): Promise<void> }`
  - `new McpSessionManager({ redis; keyPrefix; ttlSeconds; instanceId; buildServer: (record: McpSessionRecord, sessionId: string) => McpServer; eventStore })` with `getOrCreateTransport(sessionId: string|undefined, record: McpSessionRecord|null)`, `lookupRecord(id)`, `close(id)`, throwing `SessionNotFoundHere` (statusCode 404) on mis-route.
  - `McpSessionRecord = { principal: Principal; ownerInstanceId: string; createdAt: number; lastSeenAt: number }`
  - Existing handlers: `createRankheldMcpToolHandlers()[name]({ input, auth })` where `auth: McpRequestAuth = { userId; clientId; scopes; resource; tokenId }`.

---

## Status of v1 tasks

- **Task 1 (deps + nitro externals): DONE** (`7968879`). Keep. (Note: ancestor `0c5b86f` already added the SDK; the nitro-externals line is belt-and-suspenders.)
- v1 Tasks 3/4/5 (build-server, event-store, session-manager): **DROP** — already exist.
- v1 Tasks 2/6/8/9/10/11/12/13: **reshaped** into the tasks below.

---

## File Structure

Created:

- `server/utils/mcp/user/scope-guard.ts` — `requireUserScope(ctx, scope)` helper.
- `server/utils/mcp/user/tools/*.ts` — one `ToolDef` per rankheld tool (grouped by domain, mirroring `admin/tools/*`).
- `server/utils/mcp/user/tool-defs.ts` — `RANKHELD_USER_TOOL_DEFS: ToolDef<any>[]`.
- `server/utils/mcp/user/audit.ts` — `createUserMcpAuditRepository(principal)` → `AdminMcpAuditRepository` writing to `mcpToolInvocations`.
- `server/utils/mcp/user/prompts.ts`, `server/utils/mcp/user/resources.ts` — prompts, resources, completions.
- `server/utils/mcp/user/build-user-server.ts` — `buildUserMcpServer(record, sessionId): McpServer`.
- `server/utils/mcp/user/session.ts` — the user `McpSessionManager` singleton + `userPrincipalFromAuth`.
- `server/api/mcp/index.get.ts`, `server/api/mcp/index.delete.ts`.
- `docs/mcp/deployment.md`.

Modified:

- `server/utils/mcp/sdk/build-server.ts` — add optional `serverInfo` to `BuildArgs` (default preserves `rankheld-admin-mcp`). SHARED.
- `server/utils/mcp/sdk/tool-wrapper.ts` — thread an optional progress channel into `ToolRunContext`/`run` (Task 6). SHARED.
- `server/api/mcp/index.post.ts` — rewrite to the session manager.
- `app/pages/oauth-consent.vue`, `server/api/oauth/consent.post.ts` — `$fetch` submit (Task 7).

Removed (Task 7):

- `handleMcpJsonRpc`, `RANKHELD_MCP_TOOLS`, JSON-RPC types in `server/utils/mcp/server.ts` (keep `RANKHELD_MCP_INSTRUCTIONS`). Delete `server/api/mcp/__tests__/{streamable-http,tools-list}.test.ts`.

---

## Task 2: User tool registry (10 ToolDefs on the existing wrapper)

**Files:**

- Create: `server/utils/mcp/user/scope-guard.ts`
- Create: `server/utils/mcp/user/tools/projects.ts`, `.../performance.ts`, `.../annotations.ts`, `.../context-keywords.ts`
- Create: `server/utils/mcp/user/tool-defs.ts`
- Test: `server/utils/mcp/user/__tests__/tool-defs.test.ts`

**Interfaces:**

- Consumes: `ToolDef`, `ToolRunContext` (`sdk/tool-wrapper`); `createRankheldMcpToolHandlers` (`tools/handlers`); `McpScope` (`metadata`).
- Produces:
  ```ts
  export function requireUserScope(ctx: ToolRunContext, scope: McpScope): void; // throws if missing
  export function userAuthFromCtx(ctx: ToolRunContext): McpRequestAuth; // principal → auth
  export const RANKHELD_USER_TOOL_DEFS: ToolDef<any>[]; // length 10
  ```
- Each def's `run({ input, ctx })`: `requireUserScope(ctx, <scope>)` then `handlers[name]({ input: mapInput(input), auth: userAuthFromCtx(ctx) })`. Destructive flag: `true` for the 4 write tools, `false` for the 6 read tools. `inputSchema` = the Zod object from v1 Task 2 (reuse those exact shapes as `z.object({...})`). `outputSchema`: `z.looseObject({})` (permissive; the wrapper still stringifies the real result) unless a precise shape is trivial.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/user/__tests__/tool-defs.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  RANKHELD_USER_TOOL_DEFS,
  requireUserScope,
  userAuthFromCtx,
} from "../tool-defs";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

function ctx(scopes: string[]): ToolRunContext {
  return {
    principal: { kind: "user", userId: "u1", clientId: "c1", scopes },
    sessionId: "s1",
    requestId: "r1",
    secret: "x",
    nowMs: () => 0,
  };
}

describe("RANKHELD_USER_TOOL_DEFS", () => {
  it("defines all 10 tools; reads non-destructive, writes destructive", () => {
    expect(RANKHELD_USER_TOOL_DEFS).toHaveLength(10);
    const byName = Object.fromEntries(
      RANKHELD_USER_TOOL_DEFS.map((d) => [d.name, d]),
    );
    expect(byName.rankheld_list_projects.destructive).toBe(false);
    expect(byName.rankheld_create_annotation.destructive).toBe(true);
  });

  it("requireUserScope throws when the scope is absent", () => {
    expect(() =>
      requireUserScope(
        ctx(["rankheld:project:read"]),
        "rankheld:annotation:write",
      ),
    ).toThrow();
    expect(() =>
      requireUserScope(
        ctx(["rankheld:annotation:write"]),
        "rankheld:annotation:write",
      ),
    ).not.toThrow();
  });

  it("run() enforces scope before calling the handler", async () => {
    const def = RANKHELD_USER_TOOL_DEFS.find(
      (d) => d.name === "rankheld_create_annotation",
    )!;
    await expect(
      def.run({
        input: {
          project_cuid: "p",
          date: "2026-01-01",
          note: "n",
          kind: "measure",
          keywords: [],
          pages: [],
        },
        ctx: ctx(["rankheld:project:read"]),
      }),
    ).rejects.toThrow();
  });

  it("userAuthFromCtx maps a user principal to McpRequestAuth", () => {
    const auth = userAuthFromCtx(ctx(["rankheld:project:read"]));
    expect(auth.userId).toBe("u1");
    expect(auth.clientId).toBe("c1");
    expect(auth.scopes).toContain("rankheld:project:read");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/user/__tests__/tool-defs.test.ts`
Expected: FAIL — cannot find `../tool-defs`.

- [ ] **Step 3: Implement scope-guard.ts**

```ts
// server/utils/mcp/user/scope-guard.ts
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import type { McpScope } from "#server/utils/mcp/metadata";
import type { McpRequestAuth } from "#server/utils/mcp/auth";

export function requireUserScope(ctx: ToolRunContext, scope: McpScope): void {
  const p = ctx.principal;
  if (p.kind !== "user" || !p.scopes.includes(scope)) {
    throw Object.assign(new Error(`Missing required scope: ${scope}`), {
      statusCode: 403,
    });
  }
}

export function userAuthFromCtx(ctx: ToolRunContext): McpRequestAuth {
  const p = ctx.principal;
  if (p.kind !== "user")
    throw new Error("User tool invoked without a user principal");
  return {
    userId: p.userId,
    clientId: p.clientId,
    scopes: p.scopes as McpScope[],
    resource: "",
    tokenId: "",
  };
}
```

- [ ] **Step 4: Implement the tool defs**

Group by domain. Each def reuses the exact Zod input shapes documented in the v1 plan (Task 2 of `2026-07-26-mcp-sdk-adoption.md`) — copy those `z.object({...})` shapes verbatim, adapting to the `ToolDef` object form. Map snake_case input keys to whatever the handler expects (check each handler in `server/utils/mcp/tools/*`). Example for the projects domain:

```ts
// server/utils/mcp/user/tools/projects.ts
import { z } from "zod";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { requireUserScope, userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

export const rankheldListProjectsDef: ToolDef<{
  limit?: number;
  cursor?: string;
}> = {
  name: "rankheld_list_projects",
  description: "List Rankheld projects visible to the authenticated user.",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().optional(),
  }),
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:project:read");
    return handlers.rankheld_list_projects({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

export const rankheldGetProjectContextDef: ToolDef<{ project_cuid: string }> = {
  name: "rankheld_get_project_context",
  description: "Return compact project metadata and available metric context.",
  inputSchema: z.object({ project_cuid: z.string().min(1) }),
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:project:read");
    return handlers.rankheld_get_project_context({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};
```

Create the remaining 8 defs the same way, in the grouped files:

- `performance.ts`: `rankheld_analyze_performance` (scope `rankheld:analysis:read`), `rankheld_list_sync_events` (`rankheld:analysis:read`).
- `annotations.ts`: `rankheld_get_annotation_timeline` (`rankheld:analysis:read`, read), `rankheld_get_measure_board` (`rankheld:analysis:read`, read), `rankheld_create_annotation` (`rankheld:annotation:write`, **destructive**), `rankheld_update_annotation` (`rankheld:annotation:write`, **destructive**).
- `context-keywords.ts`: `rankheld_set_project_context` (`rankheld:context:write`, **destructive**), `rankheld_set_keyword_target_page` (`rankheld:keyword:write`, **destructive**).

Use the exact input Zod shapes and `requiredScope` mapping from v1 Task 2. For each **destructive** def, ADD `confirmToken: z.string().optional()` to its `inputSchema` — this is REQUIRED and matches the admin convention (`admin/tools/queues.ts`, `schedules.ts`). `wrapTool` re-parses raw input through `def.inputSchema.safeParse`, and `z.object` strips unknown keys, so without this field the confirm token never reaches the wrapper and every destructive call is stuck re-issuing the dry-run envelope (`run()` is never reached). Map input key names to the handler's expected keys (e.g. `analyze_performance` uses a nested `date_range: z.object({ from, to })` because the handler reads `input.date_range.from/to`; confirm each against the handler).

```ts
// server/utils/mcp/user/tool-defs.ts
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import {
  rankheldListProjectsDef,
  rankheldGetProjectContextDef,
} from "./tools/projects";
import {
  rankheldAnalyzePerformanceDef,
  rankheldListSyncEventsDef,
} from "./tools/performance";
import {
  rankheldGetAnnotationTimelineDef,
  rankheldGetMeasureBoardDef,
  rankheldCreateAnnotationDef,
  rankheldUpdateAnnotationDef,
} from "./tools/annotations";
import {
  rankheldSetProjectContextDef,
  rankheldSetKeywordTargetPageDef,
} from "./tools/context-keywords";
export { requireUserScope, userAuthFromCtx } from "./scope-guard";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous ToolDef<I> array
export const RANKHELD_USER_TOOL_DEFS: ToolDef<any>[] = [
  rankheldListProjectsDef,
  rankheldGetProjectContextDef,
  rankheldAnalyzePerformanceDef,
  rankheldListSyncEventsDef,
  rankheldGetAnnotationTimelineDef,
  rankheldGetMeasureBoardDef,
  rankheldCreateAnnotationDef,
  rankheldUpdateAnnotationDef,
  rankheldSetProjectContextDef,
  rankheldSetKeywordTargetPageDef,
];
```

- [ ] **Step 5: Run tests + typecheck**

Run: `npx vitest run server/utils/mcp/user` — Expected: PASS.
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/user/scope-guard.ts server/utils/mcp/user/tools server/utils/mcp/user/tool-defs.ts server/utils/mcp/user/__tests__/tool-defs.test.ts
git commit -m "feat(mcp): user MCP tool registry on the shared SDK wrapper"
```

---

## Task 3: User audit adapter + user server builder

**Files:**

- Create: `server/utils/mcp/user/audit.ts`
- Create: `server/utils/mcp/user/build-user-server.ts`
- Modify: `server/utils/mcp/sdk/build-server.ts` (add optional `serverInfo`) — SHARED
- Test: `server/utils/mcp/user/__tests__/audit.test.ts`, `.../__tests__/build-user-server.test.ts`

**Interfaces:**

- Consumes: `AdminMcpAuditRepository` (`admin/audit`), `buildMcpJson…` helpers (`audit.ts`: `buildMcpToolInvocationAudit`, `recordMcpToolInvocation`, `createPostgresMcpAuditRepository`), `RANKHELD_USER_TOOL_DEFS` (Task 2), `buildMcpServer` (sdk), `RANKHELD_MCP_INSTRUCTIONS` (`server.ts`), `getMcpTokenIssuerOptions` (`oauth-runtime`).
- Produces:
  ```ts
  export function createUserMcpAuditRepository(
    principal: Extract<Principal, { kind: "user" }>,
  ): AdminMcpAuditRepository;
  export function buildUserMcpServer(
    record: McpSessionRecord,
    sessionId: string,
  ): McpServer;
  ```
- The audit adapter maps `AdminMcpAuditInput` → the existing `mcpToolInvocations` table via `buildMcpToolInvocationAudit`/`recordMcpToolInvocation`, filling `userId`/`clientId`/`scopes` from the bound principal and mapping status `"dry_run"|"confirm_rejected"` to a string the user table accepts.

- [ ] **Step 1: Write the failing test (audit adapter)**

```ts
// server/utils/mcp/user/__tests__/audit.test.ts
import { describe, expect, it, vi } from "vitest";
import { createUserMcpAuditRepository } from "../audit";

vi.mock("#server/utils/mcp/audit", async (orig) => {
  const actual = await orig<typeof import("#server/utils/mcp/audit")>();
  return {
    ...actual,
    recordMcpToolInvocation: vi.fn().mockResolvedValue(undefined),
  };
});
import { recordMcpToolInvocation } from "#server/utils/mcp/audit";

describe("createUserMcpAuditRepository", () => {
  it("records a user tool invocation with the bound principal", async () => {
    const repo = createUserMcpAuditRepository({
      kind: "user",
      userId: "u1",
      clientId: "c1",
      scopes: ["rankheld:project:read"],
    });
    await repo.insert({
      sessionId: "s1",
      toolName: "rankheld_list_projects",
      requestId: "r1",
      input: { limit: 5 },
      output: { items: [] },
      status: "ok",
      wasConfirmed: false,
      durationMs: 3,
    });
    expect(recordMcpToolInvocation).toHaveBeenCalledOnce();
    const [audit] = (recordMcpToolInvocation as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(audit.userId).toBe("u1");
    expect(audit.toolName).toBe("rankheld_list_projects");
    expect(audit.status).toBe("ok");
  });
});
```

- [ ] **Step 2: Run test to verify it fails** — `npx vitest run server/utils/mcp/user/__tests__/audit.test.ts` → FAIL.

- [ ] **Step 3: Implement audit.ts**

```ts
// server/utils/mcp/user/audit.ts
import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import type { Principal } from "#server/utils/mcp/sdk/principal";
import {
  buildMcpToolInvocationAudit,
  recordMcpToolInvocation,
  createPostgresMcpAuditRepository,
} from "#server/utils/mcp/audit";

export function createUserMcpAuditRepository(
  principal: Extract<Principal, { kind: "user" }>,
): AdminMcpAuditRepository {
  const repo = createPostgresMcpAuditRepository();
  return {
    async insert(input) {
      await recordMcpToolInvocation(
        buildMcpToolInvocationAudit({
          userId: principal.userId,
          clientId: principal.clientId,
          toolName: input.toolName,
          requestId: input.requestId,
          scopes: principal.scopes,
          status: input.status, // "ok" | "error" | "dry_run" | "confirm_rejected"
          durationMs: input.durationMs ?? null,
          input: input.input,
          output: input.output,
          errorMessage: input.errorMessage ?? null,
        }),
        repo,
      ).catch(() => {});
    },
  };
}
```

> Confirm `buildMcpToolInvocationAudit` accepts these fields (it does per `server/utils/mcp/audit.ts`). `projectId` is optional → omit.

- [ ] **Step 4: Add `serverInfo` to buildMcpServer (SHARED, backward-compatible)**

In `sdk/build-server.ts`, extend `BuildArgs` with `serverInfo?: { name: string; version: string }` and use it:

```ts
new McpServer(
  args.serverInfo ?? { name: "rankheld-admin-mcp", version: "1.0.0" },
  { instructions: args.instructions },
);
```

Everything else unchanged. This must not alter admin behavior (default preserved).

- [ ] **Step 5: Write the failing test (user server builder)**

```ts
// server/utils/mcp/user/__tests__/build-user-server.test.ts
import { describe, expect, it } from "vitest";
import { buildUserMcpServer } from "../build-user-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";

const record: McpSessionRecord = {
  principal: {
    kind: "user",
    userId: "u1",
    clientId: "c1",
    scopes: ["rankheld:project:read"],
  },
  ownerInstanceId: "A",
  createdAt: 0,
  lastSeenAt: 0,
};

describe("buildUserMcpServer", () => {
  it("registers the 10 user tools on a rankheld-named server", () => {
    const server = buildUserMcpServer(record, "s1");
    const names = Object.keys(
      (server as unknown as { _registeredTools: Record<string, unknown> })
        ._registeredTools,
    );
    expect(names).toContain("rankheld_list_projects");
    expect(names).toHaveLength(10);
  });
});
```

- [ ] **Step 6: Implement build-user-server.ts**

```ts
// server/utils/mcp/user/build-user-server.ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildMcpServer } from "#server/utils/mcp/sdk/build-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import { RANKHELD_MCP_INSTRUCTIONS } from "#server/utils/mcp/server";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { RANKHELD_USER_TOOL_DEFS } from "./tool-defs";
import { createUserMcpAuditRepository } from "./audit";

export function buildUserMcpServer(
  record: McpSessionRecord,
  sessionId: string,
): McpServer {
  if (record.principal.kind !== "user") {
    throw new Error("buildUserMcpServer requires a user principal");
  }
  const principal = record.principal;
  const secret = getMcpTokenIssuerOptions(useRuntimeConfig()).secret;

  const server = buildMcpServer({
    serverInfo: { name: "rankheld", version: "0.1.0" },
    instructions: RANKHELD_MCP_INSTRUCTIONS,
    toolDefs: RANKHELD_USER_TOOL_DEFS,
    sessionId,
    audit: createUserMcpAuditRepository(principal),
    makeCtx: (extra): ToolRunContext => ({
      principal,
      sessionId: extra.sessionId,
      requestId: extra.requestId,
      secret,
      nowMs: () => Date.now(),
    }),
  });
  // Prompts, resources and completions are attached in Task 5.
  return server;
}
```

> `Date.now()` is fine in server runtime code (the no-`Date.now` rule is a workflow-script constraint, not app code). If `useRuntimeConfig()` is not auto-imported in this module context, import it from `#imports`.

- [ ] **Step 7: Run tests + typecheck + admin regression**

Run: `npx vitest run server/utils/mcp/user server/utils/mcp/sdk server/utils/mcp/admin` — Expected: all PASS.
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 8: Commit**

```bash
git add server/utils/mcp/user/audit.ts server/utils/mcp/user/build-user-server.ts server/utils/mcp/sdk/build-server.ts server/utils/mcp/user/__tests__/audit.test.ts server/utils/mcp/user/__tests__/build-user-server.test.ts
git commit -m "feat(mcp): user MCP server builder + user audit adapter (serverInfo param)"
```

---

## Task 4: Wire /api/mcp routes to the session manager

**Files:**

- Create: `server/utils/mcp/user/session.ts` (singleton manager + `userPrincipalFromAuth` + `handleUserMcpRequest`)
- Modify: `server/api/mcp/index.post.ts`
- Create: `server/api/mcp/index.get.ts`, `server/api/mcp/index.delete.ts`
- Test: `server/utils/mcp/user/__tests__/handle-request.test.ts`

**Interfaces:**

- Consumes: `requireMcpBearerAuth`, `createPostgresMcpOAuthStore`, `getMcpTokenIssuerOptions`, `canonicalIssuer` (metadata); `McpSessionManager`, `SessionNotFoundHere` (sdk); `createRedisEventStore`; `buildUserMcpServer` (Task 3).
- Produces:
  ```ts
  export function userMcpSessionManager(): McpSessionManager; // singleton
  export function userPrincipalFromAuth(
    auth: McpRequestAuth,
  ): Extract<Principal, { kind: "user" }>;
  export async function handleUserMcpRequest(event: H3Event): Promise<void>;
  ```
- POST without `Mcp-Session-Id` = initialize: authenticate → build principal + record → `getOrCreateTransport(undefined, record)`. POST/GET/DELETE with a session id: authenticate → `lookupRecord(id)`; if a record exists and its `principal.userId` ≠ the token's userId → 403; `getOrCreateTransport(id, null)`; catch `SessionNotFoundHere` → 404. DELETE → `manager.close(id)` then 204. Always `transport.handleRequest(event.node.req, event.node.res, body)` and set `event._handled = true`. A 401 from auth propagates unchanged (with its `WWW-Authenticate` header).

- [ ] **Step 1: Write the failing test (auth + branch routing)**

```ts
// server/utils/mcp/user/__tests__/handle-request.test.ts
import { describe, expect, it, vi } from "vitest";

vi.mock("#server/utils/mcp/auth", () => ({ requireMcpBearerAuth: vi.fn() }));
vi.mock("../session", async (orig) => {
  const mod = await orig<typeof import("../session")>();
  return mod; // handleUserMcpRequest uses the manager singleton; inject via a seam below
});
import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { handleUserMcpRequest, __setUserMcpManagerForTests } from "../session";

function ev(method: string, headers: Record<string, string>, body?: unknown) {
  return {
    method,
    node: { req: { method, headers }, res: {} },
    _body: body,
    context: {},
  } as never;
}

describe("handleUserMcpRequest", () => {
  it("propagates a 401 (with WWW-Authenticate) when auth fails", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error("Missing MCP bearer token"), {
        statusCode: 401,
        headers: { "WWW-Authenticate": 'Bearer resource_metadata="x"' },
      }),
    );
    await expect(handleUserMcpRequest(ev("POST", {}))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("403 when the session owner differs from the token user", async () => {
    (requireMcpBearerAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: "intruder",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const handleRequest = vi.fn();
    __setUserMcpManagerForTests({
      lookupRecord: vi
        .fn()
        .mockResolvedValue({
          principal: {
            kind: "user",
            userId: "owner",
            clientId: "c1",
            scopes: [],
          },
        }),
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, sessionId: "s1" }),
      close: vi.fn(),
    } as never);
    const res = ev(
      "POST",
      { "mcp-session-id": "s1" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleUserMcpRequest(res).catch(() => {});
    expect(handleRequest).not.toHaveBeenCalled();
  });
});
```

> The test relies on a `__setUserMcpManagerForTests(manager)` seam in `session.ts`. If you prefer not to export a test seam, instead extract the routing into `handleUserMcpRequest(event, manager)` and have the route pass `userMcpSessionManager()` — then the test calls it with a fake manager directly. Pick one and keep it consistent.

- [ ] **Step 2: Run test to verify it fails** — FAIL (`../session` missing).

- [ ] **Step 3: Implement session.ts**

```ts
// server/utils/mcp/user/session.ts
import type { H3Event } from "h3";
import { Redis } from "ioredis";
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
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { canonicalIssuer } from "#server/utils/mcp/metadata";
import { buildUserMcpServer } from "./build-user-server";

let redis: Redis | undefined;
let manager: McpSessionManager | undefined;

export function userMcpSessionManager(): McpSessionManager {
  if (manager) return manager;
  redis ??= new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });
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
  );

  const mgr = userMcpSessionManager();
  const sessionId = getHeader(event, "mcp-session-id") ?? undefined;

  if (event.method === "DELETE") {
    if (sessionId) await mgr.close(sessionId);
    setResponseStatus(event, 204);
    return;
  }

  let record: McpSessionRecord | null = null;
  if (sessionId) {
    const existing = await mgr.lookupRecord(sessionId);
    if (
      existing &&
      (existing.principal.kind !== "user" ||
        existing.principal.userId !== auth.userId)
    ) {
      setResponseStatus(event, 403);
      return;
    }
  } else {
    record = {
      principal: userPrincipalFromAuth(auth),
      ownerInstanceId: "",
      createdAt: 0,
      lastSeenAt: 0,
    };
  }

  const body =
    event.method === "POST"
      ? await readBody(event).catch(() => undefined)
      : undefined;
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
```

> The manager fills `ownerInstanceId/createdAt/lastSeenAt` itself in `onsessioninitialized`; the placeholder zeros in `record` are overwritten there.

- [ ] **Step 4: Rewrite the three route adapters**

```ts
// server/api/mcp/index.post.ts (REPLACE)
import { handleUserMcpRequest } from "#server/utils/mcp/user/session";
export default defineEventHandler(async (event) => {
  try {
    await handleUserMcpRequest(event);
  } catch (error) {
    const typed = error as Error & {
      statusCode?: number;
      headers?: Record<string, string>;
    };
    for (const [k, v] of Object.entries(typed.headers ?? {}))
      setHeader(event, k, v);
    throw createError({
      statusCode: typed.statusCode ?? 500,
      message: typed.message,
    });
  }
});
```

`index.get.ts` and `index.delete.ts`: identical bodies (same try/catch calling `handleUserMcpRequest`). Create both.

- [ ] **Step 5: Run tests + typecheck**

Run: `npx vitest run server/utils/mcp/user server/api/mcp` — Expected: PASS (obsolete streamable-http/tools-list tests are removed in Task 7; if they fail here because they import the old handler, note it and proceed — Task 7 deletes them, or delete them now if they block).
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/user/session.ts server/api/mcp/index.post.ts server/api/mcp/index.get.ts server/api/mcp/index.delete.ts server/utils/mcp/user/__tests__/handle-request.test.ts
git commit -m "feat(mcp): wire /api/mcp to the stateful SDK session manager"
```

---

## Task 5: End-to-end verification + prompts + resources + completions

**Files:**

- Create: `scripts/mcp/e2e.sh` (from `.tmp/mcp-e2e.sh`, updated for `Mcp-Session-Id`)
- Create: `server/utils/mcp/user/prompts.ts`, `server/utils/mcp/user/resources.ts`
- Modify: `server/utils/mcp/user/build-user-server.ts` (attach prompts/resources/completions)
- Test: `server/utils/mcp/user/__tests__/prompts.test.ts`, `.../resources.test.ts`

**Interfaces:**

- Produces: `registerRankheldPrompts(server)`, `registerRankheldResources(server, principal)`, `buildProjectCuidCompletion(principal)`. Attach all three inside `buildUserMcpServer` after `buildMcpServer(...)`.
- Prompts: `analyze-seo-drop`, `weekly-performance-review`. Resource: `project-context://{project_cuid}`. Completion: `project_cuid` prefix match via `rankheld_list_projects`.

- [ ] **Step 1: Verify the wired route end-to-end first**

Copy `.tmp/mcp-e2e.sh` to `scripts/mcp/e2e.sh` and update it to capture the `Mcp-Session-Id` from the `initialize` response headers and send it on subsequent calls (see v1 Task 7 Step 1 for the exact curl form). Run against a live `pnpm dev`:
Run: `bash scripts/mcp/e2e.sh`
Expected: `initialize` returns a `Mcp-Session-Id`; `tools/list` shows 10 tools; `tools/call rankheld_list_projects` returns real data with `content[0].type === "text"` and a `structuredContent` sibling. A destructive tool (e.g. `rankheld_create_annotation`) called without a `confirmToken` returns a `requiresConfirmation` envelope. Record the output in the report.

- [ ] **Step 2: Write the failing tests (prompts + resources)**

Use the same shape as v1 Task 8/9 tests (`_registeredPrompts` / `_registeredResourceTemplates`), asserting `analyze-seo-drop` references the project/range and `project-context://p1` returns the context payload as text. (Copy those test bodies from v1 plan Tasks 8 and 9.)

- [ ] **Step 3: Implement prompts.ts + resources.ts**

Copy the implementations from v1 plan Tasks 8, 9, 10 (`registerRankheldPrompts`, `registerRankheldResources`, `buildProjectCuidCompletion`) VERBATIM, with one change: resources/completions take the `principal` (not `auth`) and build `auth` via `userAuthFromCtx`-style mapping (`{ userId, clientId, scopes, resource: "", tokenId: "" }`) since there is no `ctx` outside a tool call — pass the principal captured in `buildUserMcpServer`.

- [ ] **Step 4: Attach in build-user-server.ts**

After `const server = buildMcpServer({...})` and before `return server`:

```ts
registerRankheldPrompts(server);
registerRankheldResources(server, principal);
```

Add imports. Confirm `server.registerPrompt` / `server.registerResource` / `ResourceTemplate` signatures against the installed SDK types (the admin build-server only uses `registerTool`, so these are first uses in this repo — verify).

- [ ] **Step 5: Run tests + admin regression + e2e**

Run: `npx vitest run server/utils/mcp/user server/utils/mcp/sdk server/utils/mcp/admin` — Expected: PASS.
Run: `bash scripts/mcp/e2e.sh` — Expected: still green; optionally exercise a `prompts/list` and `resources/list` call.

- [ ] **Step 6: Commit**

```bash
git add scripts/mcp/e2e.sh server/utils/mcp/user/prompts.ts server/utils/mcp/user/resources.ts server/utils/mcp/user/build-user-server.ts server/utils/mcp/user/__tests__/prompts.test.ts server/utils/mcp/user/__tests__/resources.test.ts
git commit -m "feat(mcp): user MCP prompts, resources, completions + e2e script"
```

---

## Task 6: Progress notifications for analyze_performance (SHARED infra change)

**Files:**

- Modify: `server/utils/mcp/sdk/tool-wrapper.ts` (thread progress into `ToolRunContext`) — SHARED
- Modify: `server/utils/mcp/sdk/build-server.ts` (populate progress from SDK `extra`) — SHARED
- Modify: `server/utils/mcp/user/tools/performance.ts` (emit progress in `rankheld_analyze_performance`)
- Test: `server/utils/mcp/user/__tests__/progress.test.ts`

**Interfaces:**

- Add optional `sendProgress?: (p: { progress: number; total: number; message: string }) => Promise<void>` to `ToolRunContext`. `build-server.ts` builds it from the SDK callback's `extra` (`extra.sendNotification` + `extra._meta.progressToken`); when no `progressToken`, `sendProgress` is a no-op. This keeps admin tools unaffected (they simply never call it).

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/user/__tests__/progress.test.ts
import { describe, expect, it, vi } from "vitest";
import { rankheldAnalyzePerformanceDef } from "../tools/performance";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

it("analyze_performance emits progress when sendProgress is present", async () => {
  const sendProgress = vi.fn().mockResolvedValue(undefined);
  const ctx: ToolRunContext = {
    principal: {
      kind: "user",
      userId: "u1",
      clientId: "c1",
      scopes: ["rankheld:analysis:read"],
    },
    sessionId: "s1",
    requestId: "r1",
    secret: "x",
    nowMs: () => 0,
    sendProgress,
  };
  // handler is real but hits the DB; stub via the handlers module if needed, or
  // assert sendProgress was invoked at least once around the call.
  await rankheldAnalyzePerformanceDef
    .run({
      input: {
        project_cuid: "p1",
        from: "2026-01-01",
        to: "2026-02-01",
        focus: "mixed",
      },
      ctx,
    })
    .catch(() => {});
  expect(sendProgress).toHaveBeenCalled();
});
```

> Stub `createRankheldMcpToolHandlers` in this test so the DB is not hit; assert `sendProgress` fires before and after the handler call.

- [ ] **Step 2: Run test to verify it fails** — FAIL (`sendProgress` not on ctx / not emitted).

- [ ] **Step 3: Thread progress through the shared wrapper**

In `sdk/tool-wrapper.ts`, add `sendProgress?` to `ToolRunContext`. In `sdk/build-server.ts`, in the registered SDK callback, build a `sendProgress` from `extra` and pass it into `makeCtx`’s result — simplest: extend `makeCtx` to receive the `extra` and let each server builder wire it. To avoid changing every `makeCtx`, populate progress in build-server by wrapping: after `const ctx = args.makeCtx({...})`, set `ctx.sendProgress = buildProgressFromExtra(extra)` when a `progressToken` is present. Keep the admin path unaffected (admin tools ignore `sendProgress`).

```ts
// in build-server.ts callback, before calling wrapped():
const token = (extra as { _meta?: { progressToken?: string | number } })?._meta
  ?.progressToken;
if (
  token != null &&
  typeof (extra as { sendNotification?: unknown }).sendNotification ===
    "function"
) {
  ctx.sendProgress = async (p) => {
    await (extra as { sendNotification: (n: unknown) => Promise<void> })
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, ...p },
      })
      .catch(() => {});
  };
}
```

- [ ] **Step 4: Emit progress in the analyze def**

```ts
// in rankheldAnalyzePerformanceDef.run, wrap the handler call:
requireUserScope(ctx, "rankheld:analysis:read");
await ctx.sendProgress?.({ progress: 0, total: 1, message: "Analyzing…" });
const result = await handlers.rankheld_analyze_performance({
  input,
  auth: userAuthFromCtx(ctx),
});
await ctx.sendProgress?.({ progress: 1, total: 1, message: "Done" });
return result;
```

- [ ] **Step 5: Run tests + admin regression** — `npx vitest run server/utils/mcp/user server/utils/mcp/sdk server/utils/mcp/admin` → PASS.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/sdk/tool-wrapper.ts server/utils/mcp/sdk/build-server.ts server/utils/mcp/user/tools/performance.ts server/utils/mcp/user/__tests__/progress.test.ts
git commit -m "feat(mcp): optional progress channel; analyze_performance emits progress"
```

---

## Task 7: Remove the hand-rolled handler + consent robustness

**Files:**

- Modify: `server/utils/mcp/server.ts` (drop `RANKHELD_MCP_TOOLS`, `handleMcpJsonRpc`, JSON-RPC types; keep `RANKHELD_MCP_INSTRUCTIONS`)
- Delete: `server/api/mcp/__tests__/streamable-http.test.ts`, `server/api/mcp/__tests__/tools-list.test.ts`
- Modify: `app/pages/oauth-consent.vue`, `server/api/oauth/consent.post.ts` (fetch submit — permanent Origin fix)
- Test: extend `app/pages/oauth-consent.test.ts`

- [ ] **Step 1: Grep importers** — `grep -rn "handleMcpJsonRpc\|RANKHELD_MCP_TOOLS\|isMcpJsonRpcNoResponse\|MCP_JSON_RPC_NO_RESPONSE" server/ | grep -v node_modules` → only `server.ts` + the two legacy tests.

- [ ] **Step 2: Delete the dead exports** from `server.ts`, keeping only `RANKHELD_MCP_INSTRUCTIONS` (verbatim string).

- [ ] **Step 3: Remove obsolete tests** — `git rm server/api/mcp/__tests__/streamable-http.test.ts server/api/mcp/__tests__/tools-list.test.ts`.

- [ ] **Step 4: Consent `$fetch` submit** — implement v1 plan Task 13 Steps 1–4 (server returns `{ redirect }` for `X-Requested-With: fetch`; `oauth-consent.vue` submits via `$fetch` and `window.location.assign(res.redirect)`). Keep the `/oauth-consent` referrer-policy routeRule as belt-and-suspenders.

- [ ] **Step 5: Typecheck + full suite** — `pnpm typecheck` and `npx vitest run server/utils/mcp server/api/mcp server/api/oauth app/pages/oauth-consent.test.ts` → all pass, 0 fail.

- [ ] **Step 6: Commit**

```bash
git add -A server/utils/mcp/server.ts server/api/mcp/__tests__ app/pages/oauth-consent.vue app/pages/oauth-consent.test.ts server/api/oauth/consent.post.ts
git commit -m "refactor(mcp): remove hand-rolled handler; consent submits via fetch"
```

---

## Task 8: Deployment docs (sticky routing)

Same as v1 Task 14 — create `docs/mcp/deployment.md` documenting `MCP_INSTANCE_ID`, Traefik sticky routing on `Mcp-Session-Id`, the mis-route 404 fallback (already implemented by `McpSessionManager.SessionNotFoundHere`), and shared `REDIS_URL`. Note the user session keyPrefix `mcp:user:session:`. Commit.

---

## Self-Review

**Spec coverage (v1 goals mapped to reuse):**

- SDK transport/tools/session/event-store → REUSED (`sdk/*`), not rebuilt. ✓
- All 10 user tools with input validation + text/structuredContent + isError framing → Task 2/3 via `wrapTool`. ✓ (`type:"json"` impossible — wrapper emits `text`.)
- Destructive-tool confirmation → free via `wrapTool` confirm-gate. ✓
- Stateful, multi-instance, mis-route 404 → REUSED (`McpSessionManager`) + Task 4 wiring + Task 8 docs. ✓
- Auth unchanged, per-request re-verify, owner guard → Task 4. ✓
- Prompts/resources/completions → Task 5. Progress → Task 6. ✓
- Remove hand-rolled handler + consent fix → Task 7. ✓

**Placeholder scan:** none. SDK-first-use points (prompts/resources/ResourceTemplate, progress `extra`) carry "confirm against installed types" notes.

**Type consistency:** `ToolDef`, `ToolRunContext`, `Principal`, `McpSessionRecord`, `AdminMcpAuditRepository`, `buildMcpServer(serverInfo)`, `McpSessionManager`, `buildUserMcpServer`, `userMcpSessionManager`, `handleUserMcpRequest`, `userPrincipalFromAuth`, `requireUserScope`, `userAuthFromCtx` used consistently across tasks.

**Shared-infra risk:** Tasks 3 and 6 modify `sdk/build-server.ts` (and 6 also `sdk/tool-wrapper.ts`). Both keep admin green via the mandated `npx vitest run …/sdk …/admin` gate.
