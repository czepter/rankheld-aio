# MCP SDK Adoption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hand-rolled MCP JSON-RPC handler with `@modelcontextprotocol/sdk` on a stateful, multi-instance Streamable HTTP transport, migrating all 10 tools and adding prompts, resources, completions and progress.

**Architecture:** Nitro routes (`server/api/mcp/{index.post,index.get,index.delete}.ts`) stay thin adapters that authenticate via the existing custom OAuth, then hand the raw Node req/res to an SDK `StreamableHTTPServerTransport`. A `McpServer` is built per session with the caller's auth bound in. Sessions are stateful (server can push progress/notifications); session records + SSE event replay live in Redis so any instance can validate a session and sticky routing keeps the live transport in-process on its owner instance. Custom Postgres OAuth is retained unchanged.

**Tech Stack:** Nuxt 3 / Nitro / h3, `@modelcontextprotocol/sdk@^1.29`, Zod, ioredis (existing `REDIS_URL`), Drizzle (unchanged tool repositories), Vitest.

## Global Constraints

- SDK pinned to latest stable `1.x` (currently `1.29.0`). Do NOT use `@modelcontextprotocol/{server,node}@2.0.0-alpha.*` — remove them.
- No new infrastructure. Reuse `ioredis` via `new Redis(process.env.REDIS_URL || "redis://localhost:6379", { maxRetriesPerRequest: null })` — the pattern in `server/utils/cache.ts` and `server/utils/events.ts`.
- No database migration — sessions are transient (Redis + TTL). No `pgEnum`/`CREATE TYPE` (project rule: enums live in Zod/TS).
- Custom OAuth (`server/utils/mcp/{oauth,auth,token,scope,metadata,oauth-store}.ts`, `server/api/oauth/*`, `server/routes/.well-known/*`) is OUT OF SCOPE — do not modify.
- Tool business logic in `server/utils/mcp/tools/*` is UNCHANGED. Only its call framing changes.
- MCP content items must be `text | image | audio | resource | resource_link` — never `type:"json"`.
- Errors on the wire must be JSON-RPC error frames — never a Nitro error envelope or a stack trace.
- Every access-token check remains `requireMcpBearerAuth`; a 401 keeps returning `WWW-Authenticate: Bearer resource_metadata="…"`.
- Verify exact SDK class/function signatures against installed types (`node_modules/@modelcontextprotocol/sdk/dist/esm/**/*.d.ts`) at the start of any task that calls the SDK; the code below targets the 1.x API and notes the spots to confirm.

---

## File Structure

Created:

- `server/utils/mcp/sdk/tool-defs.ts` — per-tool `{ inputSchema (Zod), outputSchema (Zod), requiredScope, annotations }`.
- `server/utils/mcp/sdk/register-tools.ts` — the wrapper that binds auth, enforces scope, calls existing handlers, shapes content/errors, and audits.
- `server/utils/mcp/sdk/build-server.ts` — `buildRankheldMcpServer(auth)` → `McpServer` with tools + prompts + resources + completions.
- `server/utils/mcp/sdk/prompts.ts` — guided-workflow prompts.
- `server/utils/mcp/sdk/resources.ts` — attachable resources.
- `server/utils/mcp/sdk/redis-event-store.ts` — SDK `EventStore` over Redis.
- `server/utils/mcp/sdk/session-manager.ts` — transport lifecycle + Redis session records.
- `server/api/mcp/index.get.ts` — SSE stream (replaces the current JSON GET handler).
- `server/api/mcp/index.delete.ts` — session teardown.
- `docs/mcp/deployment.md` — Traefik sticky-routing config.

Modified:

- `server/api/mcp/index.post.ts` — rewrite to auth → session-manager → transport.
- `package.json`, `nuxt.config.ts` — deps + build config.
- `app/pages/oauth-consent.vue` — submit via `$fetch` (header-fragility fix).

Removed (final task):

- `handleMcpJsonRpc`, `RANKHELD_MCP_TOOLS`, and related JSON-RPC types in `server/utils/mcp/server.ts` (keep the `RANKHELD_MCP_INSTRUCTIONS` export). Update/rewrite the tests that target them.

---

## Task 1: Swap dependencies and build config

**Files:**

- Modify: `package.json`
- Modify: `nuxt.config.ts`

**Interfaces:**

- Produces: `@modelcontextprotocol/sdk` resolvable at `@modelcontextprotocol/sdk/server/mcp.js`, `/server/streamableHttp.js`, `/types.js`.

- [ ] **Step 1: Remove alphas, add stable SDK**

Run:

```bash
pnpm remove @modelcontextprotocol/server @modelcontextprotocol/node
pnpm add @modelcontextprotocol/sdk@^1.29.0
```

- [ ] **Step 2: Confirm the subpath exports resolve**

Run:

```bash
node -e "import('@modelcontextprotocol/sdk/server/mcp.js').then(m=>console.log(Object.keys(m))).catch(e=>{console.error(e);process.exit(1)})"
node -e "import('@modelcontextprotocol/sdk/server/streamableHttp.js').then(m=>console.log(Object.keys(m))).catch(e=>{console.error(e);process.exit(1)})"
```

Expected: prints exported names incl. `McpServer` and `StreamableHTTPServerTransport`. If it throws `ERR_PACKAGE_PATH_NOT_EXPORTED`, stop and re-check the version.

- [ ] **Step 3: Allow Nitro to bundle the SDK (ESM subpaths)**

In `nuxt.config.ts`, add a `nitro` block (merge if one exists):

```ts
  nitro: {
    externals: {
      inline: ["@modelcontextprotocol/sdk"],
    },
  },
```

- [ ] **Step 4: Typecheck + boot**

Run: `pnpm typecheck` — Expected: passes.
Run: `pnpm dev` and once up, `curl -s -o /dev/null -w "%{http_code}\n" http://localhost:9999/` — Expected: `200`.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml nuxt.config.ts
git commit -m "build(mcp): add @modelcontextprotocol/sdk 1.x, drop 2.0 alphas"
```

---

## Task 2: Tool definitions (Zod schemas + scope + annotations)

**Files:**

- Create: `server/utils/mcp/sdk/tool-defs.ts`
- Test: `server/utils/mcp/sdk/__tests__/tool-defs.test.ts`

**Interfaces:**

- Consumes: `McpScope` from `server/utils/mcp/metadata.ts`.
- Produces:

  ```ts
  export type RankheldToolName =
    | "rankheld_list_projects"
    | "rankheld_get_project_context"
    | "rankheld_analyze_performance"
    | "rankheld_list_sync_events"
    | "rankheld_get_annotation_timeline"
    | "rankheld_get_measure_board"
    | "rankheld_create_annotation"
    | "rankheld_update_annotation"
    | "rankheld_set_project_context"
    | "rankheld_set_keyword_target_page";
  export type ToolDef = {
    description: string;
    requiredScope: McpScope;
    inputSchema: z.ZodRawShape; // registerTool expects a raw shape, not z.object(...)
    annotations: {
      readOnlyHint?: boolean;
      destructiveHint?: boolean;
      idempotentHint?: boolean;
    };
  };
  export const RANKHELD_TOOL_DEFS: Record<RankheldToolName, ToolDef>;
  ```

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/tool-defs.test.ts
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { RANKHELD_TOOL_DEFS } from "../tool-defs";

describe("RANKHELD_TOOL_DEFS", () => {
  it("defines all 10 tools with a required scope and a Zod input shape", () => {
    const names = Object.keys(RANKHELD_TOOL_DEFS);
    expect(names).toHaveLength(10);
    for (const def of Object.values(RANKHELD_TOOL_DEFS)) {
      expect(typeof def.description).toBe("string");
      expect(def.requiredScope).toMatch(/^rankheld:/);
      // inputSchema is a ZodRawShape → wrappable in z.object
      expect(() => z.object(def.inputSchema)).not.toThrow();
    }
  });

  it("marks read tools readOnly and write tools destructive", () => {
    expect(
      RANKHELD_TOOL_DEFS.rankheld_list_projects.annotations.readOnlyHint,
    ).toBe(true);
    expect(
      RANKHELD_TOOL_DEFS.rankheld_create_annotation.annotations.destructiveHint,
    ).toBe(true);
  });

  it("validates list_projects input (limit bounds, optional cursor)", () => {
    const shape = z.object(
      RANKHELD_TOOL_DEFS.rankheld_list_projects.inputSchema,
    );
    expect(shape.safeParse({ limit: 5 }).success).toBe(true);
    expect(shape.safeParse({ limit: 0 }).success).toBe(false);
    expect(shape.safeParse({}).success).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/tool-defs.test.ts`
Expected: FAIL — cannot find module `../tool-defs`.

- [ ] **Step 3: Implement tool-defs.ts**

Translate the raw JSON-Schema currently in `server/utils/mcp/server.ts` (`RANKHELD_MCP_TOOLS`) into Zod shapes. The three tools with `additionalProperties:true` today accept a fuller shape derived from their handler's `Parameters<>` — encode those handler params explicitly (read them from `server/utils/mcp/tools/*.ts`).

```ts
// server/utils/mcp/sdk/tool-defs.ts
import { z } from "zod";
import type { McpScope } from "../metadata";

export type RankheldToolName =
  | "rankheld_list_projects"
  | "rankheld_get_project_context"
  | "rankheld_analyze_performance"
  | "rankheld_list_sync_events"
  | "rankheld_get_annotation_timeline"
  | "rankheld_get_measure_board"
  | "rankheld_create_annotation"
  | "rankheld_update_annotation"
  | "rankheld_set_project_context"
  | "rankheld_set_keyword_target_page";

export type ToolDef = {
  description: string;
  requiredScope: McpScope;
  inputSchema: z.ZodRawShape;
  annotations: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
  };
};

const cuid = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

export const RANKHELD_TOOL_DEFS: Record<RankheldToolName, ToolDef> = {
  rankheld_list_projects: {
    description: "List Rankheld projects visible to the authenticated user.",
    requiredScope: "rankheld:project:read",
    annotations: { readOnlyHint: true },
    inputSchema: {
      limit: z.number().int().min(1).max(100).optional(),
      cursor: z.string().optional(),
    },
  },
  rankheld_get_project_context: {
    description:
      "Return compact project metadata and available metric context.",
    requiredScope: "rankheld:project:read",
    annotations: { readOnlyHint: true },
    inputSchema: { project_cuid: cuid },
  },
  rankheld_analyze_performance: {
    description: "Analyze project GSC/CWV/page performance for a date range.",
    requiredScope: "rankheld:analysis:read",
    annotations: { readOnlyHint: true },
    inputSchema: {
      project_cuid: cuid,
      from: isoDate,
      to: isoDate,
      focus: z.enum(["queries", "pages", "cwv", "mixed"]).default("mixed"),
    },
  },
  rankheld_list_sync_events: {
    description: "List recent sync and worker events for a project.",
    requiredScope: "rankheld:analysis:read",
    annotations: { readOnlyHint: true },
    inputSchema: {
      project_cuid: cuid,
      limit: z.number().int().min(1).max(100).optional(),
      cursor: z.string().optional(),
    },
  },
  rankheld_get_annotation_timeline: {
    description: "Read existing performance annotations for a project.",
    requiredScope: "rankheld:analysis:read",
    annotations: { readOnlyHint: true },
    inputSchema: {
      project_cuid: cuid,
      limit: z.number().int().min(1).max(100).optional(),
      cursor: z.string().optional(),
      kind: z.string().optional(),
    },
  },
  rankheld_get_measure_board: {
    description: "Read measure annotations grouped by status and priority.",
    requiredScope: "rankheld:analysis:read",
    annotations: { readOnlyHint: true },
    inputSchema: {
      project_cuid: cuid,
      limit: z.number().int().min(1).max(100).optional(),
    },
  },
  rankheld_create_annotation: {
    description: "Create a performance annotation or measure.",
    requiredScope: "rankheld:annotation:write",
    annotations: { destructiveHint: true },
    inputSchema: {
      project_cuid: cuid,
      date: isoDate,
      note: z.string().min(1),
      kind: z.string().min(1),
      status: z.string().optional(),
      priority: z.string().optional(),
      evidence: z.unknown().optional(),
      keywords: z.array(z.string()).default([]),
      pages: z.array(z.string()).default([]),
      idempotency_key: z.string().optional(),
    },
  },
  rankheld_update_annotation: {
    description: "Update a performance annotation or measure.",
    requiredScope: "rankheld:annotation:write",
    annotations: { destructiveHint: true, idempotentHint: true },
    inputSchema: {
      annotation_cuid: cuid,
      project_cuid: cuid.optional(),
      date: isoDate.optional(),
      note: z.string().optional(),
      kind: z.string().optional(),
      status: z.string().optional(),
      priority: z.string().optional(),
      evidence: z.unknown().optional(),
      keywords: z.array(z.string()).optional(),
      pages: z.array(z.string()).optional(),
    },
  },
  rankheld_set_project_context: {
    description: "Persist project-specific agent context.",
    requiredScope: "rankheld:context:write",
    annotations: { destructiveHint: true, idempotentHint: true },
    inputSchema: {
      project_cuid: cuid,
      context_key: z.string().min(1),
      content: z.string(),
      content_type: z.string().default("text/markdown"),
    },
  },
  rankheld_set_keyword_target_page: {
    description: "Set the target page mapping for a project keyword query.",
    requiredScope: "rankheld:keyword:write",
    annotations: { destructiveHint: true, idempotentHint: true },
    inputSchema: {
      project_cuid: cuid,
      target_page_cuid: cuid,
      keyword_query: z.string().optional(),
      keyword_query_cuid: z.string().optional(),
    },
  },
};
```

> Cross-check every field name and requiredness against the corresponding handler in `server/utils/mcp/tools/*.ts` before finishing — the handler is the source of truth for what keys it reads.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/tool-defs.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/sdk/tool-defs.ts server/utils/mcp/sdk/__tests__/tool-defs.test.ts
git commit -m "feat(mcp): Zod tool definitions with scopes and annotations"
```

---

## Task 3: Tool wrapper + build-server (tools only)

**Files:**

- Create: `server/utils/mcp/sdk/register-tools.ts`
- Create: `server/utils/mcp/sdk/build-server.ts`
- Test: `server/utils/mcp/sdk/__tests__/register-tools.test.ts`

**Interfaces:**

- Consumes: `RANKHELD_TOOL_DEFS` (Task 2); `createRankheldMcpToolHandlers` from `server/utils/mcp/tools/handlers.ts`; `requireMcpScope` from `server/utils/mcp/scope.ts`; `McpRequestAuth` from `server/utils/mcp/auth.ts`; `recordMcpToolInvocation` + `buildMcpToolInvocationAudit` + `createPostgresMcpAuditRepository` from `server/utils/mcp/audit.ts`.
- Produces:
  ```ts
  // register-tools.ts
  export function registerRankheldTools(
    server: McpServer,
    auth: McpRequestAuth,
    deps?: {
      handlers?: ReturnType<typeof createRankheldMcpToolHandlers>;
      audit?: McpToolInvocationAuditRepository;
    },
  ): void;
  // build-server.ts
  export function buildRankheldMcpServer(auth: McpRequestAuth): McpServer;
  ```
- The tool callback returns MCP `CallToolResult`: `{ content: [{ type: "text", text: string }], structuredContent: unknown }`, or `{ content: [{ type: "text", text }], isError: true }` on failure.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/register-tools.test.ts
import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldTools } from "../register-tools";
import type { McpRequestAuth } from "../../auth";

function auth(scopes: string[]): McpRequestAuth {
  return {
    userId: "u1",
    clientId: "c1",
    scopes: scopes as never,
    resource: "r",
    tokenId: "t1",
  };
}

async function callTool(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
) {
  // McpServer exposes the registered tool callbacks; drive them directly.
  // (Uses the public server.server request handler; see SDK InMemoryTransport
  //  in the SDK test utils if a fuller path is preferred.)
  return (
    server as unknown as {
      _registeredTools: Record<
        string,
        { callback: (a: unknown, extra: unknown) => Promise<unknown> }
      >;
    }
  )._registeredTools[name].callback(args, {});
}

describe("registerRankheldTools", () => {
  it("returns text + structuredContent (never type:json)", async () => {
    const handlers = {
      rankheld_list_projects: vi
        .fn()
        .mockResolvedValue({ items: [{ cuid: "p1" }], nextCursor: null }),
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldTools(server, auth(["rankheld:project:read"]), {
      handlers,
      audit: { insertToolInvocationAudit: vi.fn() },
    });
    const res = (await callTool(server, "rankheld_list_projects", {
      limit: 5,
    })) as {
      content: { type: string; text: string }[];
      structuredContent: unknown;
    };
    expect(res.content[0].type).toBe("text");
    expect(JSON.parse(res.content[0].text)).toEqual({
      items: [{ cuid: "p1" }],
      nextCursor: null,
    });
    expect(res.structuredContent).toEqual({
      items: [{ cuid: "p1" }],
      nextCursor: null,
    });
  });

  it("rejects a tool whose required scope is missing", async () => {
    const handlers = { rankheld_create_annotation: vi.fn() } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldTools(server, auth(["rankheld:project:read"]), {
      handlers,
      audit: { insertToolInvocationAudit: vi.fn() },
    });
    const res = (await callTool(server, "rankheld_create_annotation", {
      project_cuid: "p",
      date: "2026-01-01",
      note: "n",
      kind: "measure",
    })) as { isError?: boolean };
    expect(res.isError).toBe(true);
    expect(
      (
        handlers as never as {
          rankheld_create_annotation: ReturnType<typeof vi.fn>;
        }
      ).rankheld_create_annotation,
    ).not.toHaveBeenCalled();
  });

  it("returns isError (not a thrown 404 envelope) when the handler throws", async () => {
    const handlers = {
      rankheld_get_project_context: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("Project not found"), { statusCode: 404 }),
        ),
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldTools(server, auth(["rankheld:project:read"]), {
      handlers,
      audit: { insertToolInvocationAudit: vi.fn() },
    });
    const res = (await callTool(server, "rankheld_get_project_context", {
      project_cuid: "x",
    })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("Project not found");
    expect(res.content[0].text).not.toContain("statusCode");
  });
});
```

> If `_registeredTools` is not the actual private field name in the installed SDK, replace `callTool` with the SDK's `InMemoryTransport` pair + a `Client` from `@modelcontextprotocol/sdk/client/index.js` and call `client.callTool(...)`. Confirm against `dist/esm/server/mcp.d.ts`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/register-tools.test.ts`
Expected: FAIL — cannot find `../register-tools`.

- [ ] **Step 3: Implement register-tools.ts**

```ts
// server/utils/mcp/sdk/register-tools.ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { McpRequestAuth } from "../auth";
import { requireMcpScope } from "../scope";
import { createRankheldMcpToolHandlers } from "../tools/handlers";
import {
  buildMcpToolInvocationAudit,
  createPostgresMcpAuditRepository,
  recordMcpToolInvocation,
  type McpToolInvocationAuditRepository,
} from "../audit";
import { RANKHELD_TOOL_DEFS, type RankheldToolName } from "./tool-defs";

type Handlers = ReturnType<typeof createRankheldMcpToolHandlers>;

function textResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

function errorResult(message: string) {
  // JSON-RPC-framed tool error: isError keeps the session alive and leaks no
  // stack/HTTP envelope. Auth (401) is handled earlier, outside the transport.
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

export function registerRankheldTools(
  server: McpServer,
  auth: McpRequestAuth,
  deps: { handlers?: Handlers; audit?: McpToolInvocationAuditRepository } = {},
): void {
  const handlers = deps.handlers ?? createRankheldMcpToolHandlers();
  const audit = deps.audit ?? createPostgresMcpAuditRepository();

  for (const name of Object.keys(RANKHELD_TOOL_DEFS) as RankheldToolName[]) {
    const def = RANKHELD_TOOL_DEFS[name];
    server.registerTool(
      name,
      {
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: def.annotations,
      },
      async (input: Record<string, unknown>) => {
        const requestId = crypto.randomUUID();
        try {
          requireMcpScope(auth.scopes, def.requiredScope);
          const handler = handlers[name];
          const output = await handler({ input, auth });
          await recordMcpToolInvocation(
            buildMcpToolInvocationAudit({
              userId: auth.userId,
              clientId: auth.clientId,
              toolName: name,
              requestId,
              scopes: auth.scopes,
              status: "ok",
              input,
              output,
            }),
            audit,
          ).catch(() => {});
          return textResult(output);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Tool call failed";
          await recordMcpToolInvocation(
            buildMcpToolInvocationAudit({
              userId: auth.userId,
              clientId: auth.clientId,
              toolName: name,
              requestId,
              scopes: auth.scopes,
              status: "error",
              input,
              errorMessage: message,
            }),
            audit,
          ).catch(() => {});
          return errorResult(message);
        }
      },
    );
  }
}
```

> `requireMcpScope` currently throws an HTTP-shaped error; catching it here and returning `isError` is correct — the scope check no longer needs to reach the transport as a 403. Confirm `server.registerTool(name, config, cb)` arg order and that `config.inputSchema` accepts a `ZodRawShape` in the installed version.

- [ ] **Step 4: Implement build-server.ts**

```ts
// server/utils/mcp/sdk/build-server.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { McpRequestAuth } from "../auth";
import { RANKHELD_MCP_INSTRUCTIONS } from "../server";
import { registerRankheldTools } from "./register-tools";

export function buildRankheldMcpServer(auth: McpRequestAuth): McpServer {
  const server = new McpServer(
    { name: "rankheld", version: "0.1.0" },
    { instructions: RANKHELD_MCP_INSTRUCTIONS, capabilities: { tools: {} } },
  );
  registerRankheldTools(server, auth);
  // Prompts, resources, completions and progress are wired in Tasks 8–11.
  return server;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run server/utils/mcp/sdk` — Expected: PASS.
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/sdk/register-tools.ts server/utils/mcp/sdk/build-server.ts server/utils/mcp/sdk/__tests__/register-tools.test.ts
git commit -m "feat(mcp): SDK tool wrapper (text+structuredContent, scope, audit, isError)"
```

---

## Task 4: Redis EventStore (SSE resumability)

**Files:**

- Create: `server/utils/mcp/sdk/redis-event-store.ts`
- Test: `server/utils/mcp/sdk/__tests__/redis-event-store.test.ts`

**Interfaces:**

- Implements the SDK `EventStore` interface (from `@modelcontextprotocol/sdk/server/streamableHttp.js`): `storeEvent(streamId, message): Promise<string /* eventId */>` and `replayEventsAfter(lastEventId, { send }): Promise<string /* streamId */>`.
- Produces: `export function createRedisEventStore(redis: Redis, opts?: { ttlSeconds?: number }): EventStore;`
- Test uses `ioredis-mock` (add as devDep if not present: `pnpm add -D ioredis-mock`).

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/redis-event-store.test.ts
import { describe, expect, it } from "vitest";
import RedisMock from "ioredis-mock";
import { createRedisEventStore } from "../redis-event-store";

describe("createRedisEventStore", () => {
  it("stores events and replays only those after lastEventId in order", async () => {
    const redis = new RedisMock();
    const store = createRedisEventStore(redis as never);
    const id1 = await store.storeEvent("s1", {
      jsonrpc: "2.0",
      id: 1,
      result: {},
    } as never);
    const id2 = await store.storeEvent("s1", {
      jsonrpc: "2.0",
      id: 2,
      result: {},
    } as never);
    const seen: unknown[] = [];
    const streamId = await store.replayEventsAfter(id1, {
      send: async (_eventId: string, msg: unknown) => {
        seen.push(msg);
      },
    });
    expect(streamId).toBe("s1");
    expect(seen).toHaveLength(1);
    expect((seen[0] as { id: number }).id).toBe(2);
    expect(id2).not.toBe(id1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/redis-event-store.test.ts`
Expected: FAIL — cannot find `../redis-event-store`.

- [ ] **Step 3: Implement redis-event-store.ts**

Encode `eventId` as `${streamId}:${seq}` so `replayEventsAfter` can recover the stream and the position. Store events in a Redis sorted set (`zadd` by seq), expire after TTL.

```ts
// server/utils/mcp/sdk/redis-event-store.ts
import type { Redis } from "ioredis";
import type { EventStore } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

const DEFAULT_TTL = 60 * 30; // 30 min — matches session TTL

function key(streamId: string) {
  return `mcp:events:${streamId}`;
}
function seqKey(streamId: string) {
  return `mcp:events:${streamId}:seq`;
}

export function createRedisEventStore(
  redis: Redis,
  opts: { ttlSeconds?: number } = {},
): EventStore {
  const ttl = opts.ttlSeconds ?? DEFAULT_TTL;
  return {
    async storeEvent(streamId, message) {
      const seq = await redis.incr(seqKey(streamId));
      const eventId = `${streamId}:${seq}`;
      await redis.zadd(
        key(streamId),
        seq,
        JSON.stringify({ eventId, message }),
      );
      await redis.expire(key(streamId), ttl);
      await redis.expire(seqKey(streamId), ttl);
      return eventId;
    },
    async replayEventsAfter(lastEventId, { send }) {
      const [streamId, seqStr] = lastEventId.split(":");
      const after = Number(seqStr);
      if (!streamId || !Number.isFinite(after)) return "";
      const rows = await redis.zrangebyscore(key(streamId), after + 1, "+inf");
      for (const raw of rows) {
        const { eventId, message } = JSON.parse(raw) as {
          eventId: string;
          message: JSONRPCMessage;
        };
        await send(eventId, message);
      }
      return streamId;
    },
  };
}
```

> Confirm the `EventStore` method names/signatures against `dist/esm/server/streamableHttp.d.ts`; the 1.x interface is `storeEvent` + `replayEventsAfter({ send })`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/redis-event-store.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/sdk/redis-event-store.ts server/utils/mcp/sdk/__tests__/redis-event-store.test.ts package.json pnpm-lock.yaml
git commit -m "feat(mcp): Redis-backed EventStore for SSE resumability"
```

---

## Task 5: Session manager (transports + Redis session records)

**Files:**

- Create: `server/utils/mcp/sdk/session-manager.ts`
- Test: `server/utils/mcp/sdk/__tests__/session-manager.test.ts`

**Interfaces:**

- Consumes: `buildRankheldMcpServer` (Task 3), `createRedisEventStore` (Task 4), `StreamableHTTPServerTransport`.
- Produces:
  ```ts
  export type McpSessionRecord = {
    sessionId: string;
    userId: string;
    ownerInstanceId: string;
    createdAt: number;
    lastSeenAt: number;
  };
  export type SessionManager = {
    getOrCreateTransport(input: {
      sessionId?: string;
      auth: McpRequestAuth;
    }): Promise<
      | { transport: StreamableHTTPServerTransport; created: boolean }
      | { error: "owner-mismatch" | "not-found" | "forbidden" }
    >;
    getTransport(sessionId: string): StreamableHTTPServerTransport | undefined;
    closeSession(sessionId: string): Promise<void>;
  };
  export function createSessionManager(deps?: {
    redis?: Redis;
    instanceId?: string;
  }): SessionManager;
  ```
- Session record lives at Redis key `mcp:session:{id}` (JSON, sliding TTL 30 min). The live transport is held in an in-process `Map` on the owner instance.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/session-manager.test.ts
import { describe, expect, it, vi } from "vitest";
import RedisMock from "ioredis-mock";
import { createSessionManager } from "../session-manager";
import type { McpRequestAuth } from "../../auth";

const auth = (userId = "u1"): McpRequestAuth => ({
  userId,
  clientId: "c1",
  scopes: ["rankheld:project:read"] as never,
  resource: "r",
  tokenId: "t1",
});

describe("createSessionManager", () => {
  it("creates a session, persists the record, and reuses the transport by id", async () => {
    const redis = new RedisMock();
    const mgr = createSessionManager({
      redis: redis as never,
      instanceId: "A",
    });
    const first = await mgr.getOrCreateTransport({ auth: auth() });
    expect("transport" in first && first.created).toBe(true);
    const sessionId =
      (first as { transport: { sessionId?: string } }).transport.sessionId ??
      [...(redis as never as { data: Map<string, unknown> }).data.keys()]
        .find((k) => String(k).startsWith("mcp:session:"))!
        .replace("mcp:session:", "");
    const record = JSON.parse((await redis.get(`mcp:session:${sessionId}`))!);
    expect(record.userId).toBe("u1");
    expect(record.ownerInstanceId).toBe("A");
  });

  it("rejects a request whose token user differs from the session owner", async () => {
    const redis = new RedisMock();
    const mgr = createSessionManager({
      redis: redis as never,
      instanceId: "A",
    });
    await redis.set(
      "mcp:session:s1",
      JSON.stringify({
        sessionId: "s1",
        userId: "owner",
        ownerInstanceId: "A",
        createdAt: 1,
        lastSeenAt: 1,
      }),
    );
    const res = await mgr.getOrCreateTransport({
      sessionId: "s1",
      auth: auth("intruder"),
    });
    expect(res).toEqual({ error: "forbidden" });
  });

  it("reports owner-mismatch when the session belongs to another instance and is not in-process", async () => {
    const redis = new RedisMock();
    const mgr = createSessionManager({
      redis: redis as never,
      instanceId: "B",
    });
    await redis.set(
      "mcp:session:s2",
      JSON.stringify({
        sessionId: "s2",
        userId: "u1",
        ownerInstanceId: "A",
        createdAt: 1,
        lastSeenAt: 1,
      }),
    );
    const res = await mgr.getOrCreateTransport({
      sessionId: "s2",
      auth: auth("u1"),
    });
    expect(res).toEqual({ error: "owner-mismatch" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/session-manager.test.ts`
Expected: FAIL — cannot find `../session-manager`.

- [ ] **Step 3: Implement session-manager.ts**

```ts
// server/utils/mcp/sdk/session-manager.ts
import { Redis } from "ioredis";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { McpRequestAuth } from "../auth";
import { buildRankheldMcpServer } from "./build-server";
import { createRedisEventStore } from "./redis-event-store";

const SESSION_TTL = 60 * 30;
const sessionKey = (id: string) => `mcp:session:${id}`;

export type McpSessionRecord = {
  sessionId: string;
  userId: string;
  ownerInstanceId: string;
  createdAt: number;
  lastSeenAt: number;
};

export type SessionManager = {
  getOrCreateTransport(input: {
    sessionId?: string;
    auth: McpRequestAuth;
  }): Promise<
    | { transport: StreamableHTTPServerTransport; created: boolean }
    | { error: "owner-mismatch" | "not-found" | "forbidden" }
  >;
  getTransport(sessionId: string): StreamableHTTPServerTransport | undefined;
  closeSession(sessionId: string): Promise<void>;
};

let sharedRedis: Redis | undefined;
function defaultRedis() {
  sharedRedis ??= new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });
  return sharedRedis;
}

export function createSessionManager(
  deps: { redis?: Redis; instanceId?: string } = {},
): SessionManager {
  const redis = deps.redis ?? defaultRedis();
  const instanceId =
    deps.instanceId ?? process.env.MCP_INSTANCE_ID ?? process.pid.toString();
  const local = new Map<string, StreamableHTTPServerTransport>();
  const eventStore = createRedisEventStore(redis);

  async function readRecord(id: string): Promise<McpSessionRecord | null> {
    const raw = await redis.get(sessionKey(id));
    return raw ? (JSON.parse(raw) as McpSessionRecord) : null;
  }
  async function touch(record: McpSessionRecord) {
    record.lastSeenAt = Date.now();
    await redis.set(
      sessionKey(record.sessionId),
      JSON.stringify(record),
      "EX",
      SESSION_TTL,
    );
  }

  return {
    async getOrCreateTransport({ sessionId, auth }) {
      if (sessionId) {
        const record = await readRecord(sessionId);
        if (!record) return { error: "not-found" };
        if (record.userId !== auth.userId) return { error: "forbidden" };
        const existing = local.get(sessionId);
        if (!existing) return { error: "owner-mismatch" };
        await touch(record);
        return { transport: existing, created: false };
      }

      // New session: this instance becomes owner at initialize time.
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        eventStore,
        onsessioninitialized: async (id: string) => {
          local.set(id, transport);
          const record: McpSessionRecord = {
            sessionId: id,
            userId: auth.userId,
            ownerInstanceId: instanceId,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          await redis.set(
            sessionKey(id),
            JSON.stringify(record),
            "EX",
            SESSION_TTL,
          );
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) local.delete(transport.sessionId);
      };
      const server = buildRankheldMcpServer(auth);
      await server.connect(transport);
      return { transport, created: true };
    },

    getTransport(sessionId) {
      return local.get(sessionId);
    },

    async closeSession(sessionId) {
      const t = local.get(sessionId);
      await t?.close?.();
      local.delete(sessionId);
      await redis.del(sessionKey(sessionId));
    },
  };
}
```

> Confirm `StreamableHTTPServerTransport` constructor options (`sessionIdGenerator`, `eventStore`, `onsessioninitialized`) and the `transport.sessionId` / `onclose` / `close()` members against `dist/esm/server/streamableHttp.d.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/session-manager.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/sdk/session-manager.ts server/utils/mcp/sdk/__tests__/session-manager.test.ts
git commit -m "feat(mcp): stateful session manager with Redis records + owner guard"
```

---

## Task 6: Nitro adapters (POST / GET / DELETE)

**Files:**

- Modify: `server/api/mcp/index.post.ts`
- Create: `server/api/mcp/index.get.ts`
- Create: `server/api/mcp/index.delete.ts`
- Create: `server/utils/mcp/sdk/handle-mcp-request.ts` (shared: auth + route to transport)
- Test: `server/utils/mcp/sdk/__tests__/handle-mcp-request.test.ts`

**Interfaces:**

- Consumes: `requireMcpBearerAuth` (`server/utils/mcp/auth.ts`), `createSessionManager` (Task 5).
- Produces: `export async function handleMcpRequest(event: H3Event, manager: SessionManager): Promise<void>;` — authenticates, resolves the session, calls `transport.handleRequest(event.node.req, event.node.res, body?)`, and marks `event._handled` so Nitro does not re-send.
- A module-level singleton `SessionManager` is created once (`server/utils/mcp/sdk/manager-singleton.ts`) and shared by all three routes.

- [ ] **Step 1: Write the failing test (auth + routing branches)**

```ts
// server/utils/mcp/sdk/__tests__/handle-mcp-request.test.ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({
  requireMcpBearerAuth: vi.fn(),
}));
import { requireMcpBearerAuth } from "../../auth";
import { handleMcpRequest } from "../handle-mcp-request";

function fakeEvent(
  method: string,
  headers: Record<string, string>,
  body?: unknown,
) {
  const res = {
    statusCode: 200,
    ended: false,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
    end() {
      this.ended = true;
    },
  };
  return {
    method,
    node: { req: { method, headers }, res },
    _body: body,
    context: {},
  } as never;
}

describe("handleMcpRequest", () => {
  it("returns 401 with WWW-Authenticate when auth fails", async () => {
    (
      requireMcpBearerAuth as never as ReturnType<typeof vi.fn>
    ).mockRejectedValue(
      Object.assign(new Error("Missing MCP bearer token"), {
        statusCode: 401,
        headers: { "WWW-Authenticate": 'Bearer resource_metadata="x"' },
      }),
    );
    const manager = {
      getOrCreateTransport: vi.fn(),
      getTransport: vi.fn(),
      closeSession: vi.fn(),
    };
    const event = fakeEvent("POST", {});
    await expect(
      handleMcpRequest(event, manager as never),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("routes a POST with a valid session to the transport", async () => {
    (
      requireMcpBearerAuth as never as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      userId: "u1",
      clientId: "c1",
      scopes: [],
      resource: "r",
      tokenId: "t1",
    });
    const handleRequest = vi.fn().mockResolvedValue(undefined);
    const manager = {
      getOrCreateTransport: vi
        .fn()
        .mockResolvedValue({ transport: { handleRequest }, created: false }),
      getTransport: vi.fn(),
      closeSession: vi.fn(),
    };
    const event = fakeEvent(
      "POST",
      { "mcp-session-id": "s1" },
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
    );
    await handleMcpRequest(event, manager as never);
    expect(handleRequest).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/handle-mcp-request.test.ts`
Expected: FAIL — cannot find `../handle-mcp-request`.

- [ ] **Step 3: Implement handle-mcp-request.ts**

```ts
// server/utils/mcp/sdk/handle-mcp-request.ts
import type { H3Event } from "h3";

import { canonicalIssuer } from "../metadata";
import { requireMcpBearerAuth } from "../auth";
import { createPostgresMcpOAuthStore } from "../oauth-store";
import { getMcpTokenIssuerOptions } from "../oauth-runtime";
import type { SessionManager } from "./session-manager";

function metadataUrl(baseUrl: string) {
  return `${canonicalIssuer(baseUrl)}/.well-known/oauth-protected-resource`;
}

export async function handleMcpRequest(
  event: H3Event,
  manager: SessionManager,
): Promise<void> {
  const config = useRuntimeConfig();
  const baseUrl =
    config.public.betterAuthUrl ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:9999";

  const auth = await requireMcpBearerAuth(
    getHeader(event, "authorization") ?? undefined,
    createPostgresMcpOAuthStore(),
    getMcpTokenIssuerOptions(config),
    metadataUrl(baseUrl),
  ); // throws 401 + WWW-Authenticate on failure (adapters surface it unchanged)

  const sessionId = getHeader(event, "mcp-session-id") ?? undefined;
  const method = event.method;

  if (method === "DELETE") {
    if (sessionId) await manager.closeSession(sessionId);
    setResponseStatus(event, 204);
    return;
  }

  const body =
    method === "POST"
      ? await readBody(event).catch(() => undefined)
      : undefined;
  const resolved = await manager.getOrCreateTransport({ sessionId, auth });

  if ("error" in resolved) {
    // No session here (sticky miss / expired / not owner) → tell the client to
    // reinitialize. 404 without a body is the SDK's reinit signal.
    setResponseStatus(event, resolved.error === "forbidden" ? 403 : 404);
    return;
  }

  // Hand the raw Node req/res to the SDK; it writes + ends the response itself.
  await resolved.transport.handleRequest(event.node.req, event.node.res, body);
  event._handled = true;
}
```

> Confirm `transport.handleRequest(req, res, parsedBody?)` signature. The SDK reads the `Mcp-Session-Id` header itself for existing sessions, but we also read it to route to the right in-process transport; both must agree.

- [ ] **Step 4: Implement the three route adapters + singleton**

```ts
// server/utils/mcp/sdk/manager-singleton.ts
import { createSessionManager, type SessionManager } from "./session-manager";
let mgr: SessionManager | undefined;
export function mcpSessionManager(): SessionManager {
  return (mgr ??= createSessionManager());
}
```

```ts
// server/api/mcp/index.post.ts  (REPLACE existing contents)
import { handleMcpRequest } from "#server/utils/mcp/sdk/handle-mcp-request";
import { mcpSessionManager } from "#server/utils/mcp/sdk/manager-singleton";

export default defineEventHandler(async (event) => {
  try {
    await handleMcpRequest(event, mcpSessionManager());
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

```ts
// server/api/mcp/index.get.ts  (REPLACE existing contents)
import { handleMcpRequest } from "#server/utils/mcp/sdk/handle-mcp-request";
import { mcpSessionManager } from "#server/utils/mcp/sdk/manager-singleton";

export default defineEventHandler(async (event) => {
  try {
    await handleMcpRequest(event, mcpSessionManager());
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

```ts
// server/api/mcp/index.delete.ts  (NEW)
import { handleMcpRequest } from "#server/utils/mcp/sdk/handle-mcp-request";
import { mcpSessionManager } from "#server/utils/mcp/sdk/manager-singleton";

export default defineEventHandler(async (event) => {
  try {
    await handleMcpRequest(event, mcpSessionManager());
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

- [ ] **Step 5: Run tests + typecheck**

Run: `npx vitest run server/utils/mcp/sdk` — Expected: PASS.
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add server/api/mcp/index.post.ts server/api/mcp/index.get.ts server/api/mcp/index.delete.ts server/utils/mcp/sdk/handle-mcp-request.ts server/utils/mcp/sdk/manager-singleton.ts server/utils/mcp/sdk/__tests__/handle-mcp-request.test.ts
git commit -m "feat(mcp): Nitro POST/GET/DELETE adapters over SDK transport"
```

---

## Task 7: End-to-end integration test (stateful, real server)

**Files:**

- Create: `scripts/mcp/e2e.sh` (promoted from `.tmp/mcp-e2e.sh`, updated for session id + text content)
- Create: `server/api/mcp/__tests__/streamable-http-e2e.test.ts` (skips if `MCP_E2E=1` not set + server not reachable)

**Interfaces:**

- Consumes: the running dev server + the dev auto-login (`/api/dev/auto-login`).
- Produces: a repeatable proof that initialize → tools/list → tools/call returns `structuredContent` and that `Mcp-Session-Id` is issued and reused.

- [ ] **Step 1: Write the E2E script**

```bash
# scripts/mcp/e2e.sh
#!/usr/bin/env bash
set -euo pipefail
BASE=${BASE:-http://localhost:9999}
RESOURCE="$BASE/api/mcp"; RURI="http://localhost:5599/callback"; jar=$(mktemp)
V=$(python3 -c "import secrets,base64;print(base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode())")
C=$(python3 -c "import hashlib,base64,sys;print(base64.urlsafe_b64encode(hashlib.sha256(sys.argv[1].encode()).digest()).rstrip(b'=').decode())" "$V")
curl -s -c "$jar" -X POST "$BASE/api/dev/auto-login" >/dev/null
CID=$(curl -s -X POST "$BASE/api/oauth/register" -H 'content-type: application/json' \
  -d '{"client_name":"e2e","redirect_uris":["http://localhost:5599/callback"]}' | python3 -c "import sys,json;print(json.load(sys.stdin)['client_id'])")
SC=$(curl -s "$BASE/.well-known/oauth-protected-resource" | python3 -c "import sys,json;print(' '.join(json.load(sys.stdin)['scopes_supported']))")
LOC=$(curl -s -i -b "$jar" -X POST "$BASE/api/oauth/consent" -H 'content-type: application/json' -H "origin: $BASE" \
  -d "{\"response_type\":\"code\",\"client_id\":\"$CID\",\"redirect_uri\":\"$RURI\",\"code_challenge\":\"$C\",\"code_challenge_method\":\"S256\",\"scope\":\"$SC\",\"resource\":\"$RESOURCE\",\"decision\":\"approve\"}" | tr -d '\r' | grep -i '^location:')
CODE=$(echo "$LOC" | sed -E 's/.*[?&]code=([^&]+).*/\1/')
AT=$(curl -s -X POST "$BASE/api/oauth/token" -H 'content-type: application/json' \
  -d "{\"grant_type\":\"authorization_code\",\"code\":\"$CODE\",\"redirect_uri\":\"$RURI\",\"client_id\":\"$CID\",\"code_verifier\":\"$V\",\"resource\":\"$RESOURCE\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['access_token'])")
# initialize — capture the Mcp-Session-Id response header
SID=$(curl -s -D - -o /dev/null -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e","version":"0"}}}' \
  | tr -d '\r' | awk 'tolower($1)=="mcp-session-id:"{print $2}')
echo "session=$SID"
curl -s -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" -H "mcp-session-id: $SID" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}' -o /dev/null -w "initialized [%{http_code}]\n"
curl -s -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" -H "mcp-session-id: $SID" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"rankheld_list_projects","arguments":{"limit":5}}}'
echo
```

- [ ] **Step 2: Run it against a running dev server**

Run: `pnpm dev` (separate shell), then `bash scripts/mcp/e2e.sh`
Expected: prints a `session=<uuid>`, `initialized [202]`, and a `tools/call` result whose `content[0].type` is `"text"` with a `structuredContent` sibling (NOT `type:"json"`).

- [ ] **Step 3: Add a guarded integration test**

```ts
// server/api/mcp/__tests__/streamable-http-e2e.test.ts
import { describe, it } from "vitest";
const run = process.env.MCP_E2E === "1";
describe.skipIf(!run)("MCP streamable HTTP e2e", () => {
  it("initialize → tools/call returns text+structuredContent", async () => {
    // Drives scripts/mcp/e2e.sh via child_process and asserts on stdout.
    const { execFileSync } = await import("node:child_process");
    const out = execFileSync("bash", ["scripts/mcp/e2e.sh"], {
      encoding: "utf8",
    });
    if (!out.includes('"type": "text"') && !out.includes('"type":"text"')) {
      throw new Error(`expected text content, got:\n${out}`);
    }
    if (out.includes('"type":"json"'))
      throw new Error("regression: type:json content");
  });
});
```

- [ ] **Step 4: Commit**

```bash
git add scripts/mcp/e2e.sh server/api/mcp/__tests__/streamable-http-e2e.test.ts
git commit -m "test(mcp): promote stateful e2e flow to a repeatable script + guarded test"
```

---

## Task 8: Prompts

**Files:**

- Create: `server/utils/mcp/sdk/prompts.ts`
- Modify: `server/utils/mcp/sdk/build-server.ts` (call `registerRankheldPrompts`)
- Test: `server/utils/mcp/sdk/__tests__/prompts.test.ts`

**Interfaces:**

- Produces: `export function registerRankheldPrompts(server: McpServer): void;`
- Prompts: `analyze-seo-drop` (args: `project_cuid`, `from`, `to`) and `weekly-performance-review` (arg: `project_cuid`). Each returns messages that instruct the model to call the read tools in sequence.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/prompts.test.ts
import { describe, expect, it } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldPrompts } from "../prompts";

function getPrompt(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
) {
  return (
    server as unknown as {
      _registeredPrompts: Record<string, { callback: (a: unknown) => unknown }>;
    }
  )._registeredPrompts[name].callback(args);
}

describe("registerRankheldPrompts", () => {
  it("registers analyze-seo-drop that references the project and range", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldPrompts(server);
    const result = (await getPrompt(server, "analyze-seo-drop", {
      project_cuid: "p1",
      from: "2026-01-01",
      to: "2026-02-01",
    })) as { messages: { content: { text: string } }[] };
    expect(result.messages[0].content.text).toContain("p1");
    expect(result.messages[0].content.text).toContain("2026-01-01");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/prompts.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement prompts.ts**

```ts
// server/utils/mcp/sdk/prompts.ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerRankheldPrompts(server: McpServer): void {
  server.registerPrompt(
    "analyze-seo-drop",
    {
      description:
        "Investigate a ranking/traffic drop for a project over a date range.",
      argsSchema: {
        project_cuid: z.string().min(1),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      },
    },
    ({ project_cuid, from, to }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Investigate the SEO performance drop for project ${project_cuid} between ` +
              `${from} and ${to}. Steps: (1) call rankheld_analyze_performance with focus="mixed" ` +
              `for that range; (2) call rankheld_get_annotation_timeline to see what changed; ` +
              `(3) summarize the biggest losers (queries and pages) and the most likely causes.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "weekly-performance-review",
    {
      description: "Produce a weekly performance review for a project.",
      argsSchema: { project_cuid: z.string().min(1) },
    },
    ({ project_cuid }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Produce a weekly performance review for project ${project_cuid}: call ` +
              `rankheld_analyze_performance for the last 7 days, rankheld_get_measure_board for ` +
              `open measures, and rankheld_list_sync_events for data freshness. Summarize wins, ` +
              `regressions, and recommended next measures.`,
          },
        },
      ],
    }),
  );
}
```

> Confirm `server.registerPrompt(name, { description, argsSchema }, cb)` and the returned message content shape against `dist/esm/server/mcp.d.ts`.

- [ ] **Step 4: Wire into build-server.ts**

Add to `buildRankheldMcpServer`, after `registerRankheldTools(server, auth)`:

```ts
registerRankheldPrompts(server);
```

and the import:

```ts
import { registerRankheldPrompts } from "./prompts";
```

Add `prompts: {}` to the server capabilities object.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/prompts.test.ts` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/sdk/prompts.ts server/utils/mcp/sdk/build-server.ts server/utils/mcp/sdk/__tests__/prompts.test.ts
git commit -m "feat(mcp): guided-workflow prompts (analyze-seo-drop, weekly-performance-review)"
```

---

## Task 9: Resources

**Files:**

- Create: `server/utils/mcp/sdk/resources.ts`
- Modify: `server/utils/mcp/sdk/build-server.ts`
- Test: `server/utils/mcp/sdk/__tests__/resources.test.ts`

**Interfaces:**

- Consumes: the same repositories used by tools (call `createRankheldMcpToolHandlers()` and reuse `rankheld_get_project_context`), plus the caller `auth`.
- Produces: `export function registerRankheldResources(server: McpServer, auth: McpRequestAuth, deps?: { handlers?: Handlers }): void;`
- Resource: `project-context://{project_cuid}` returns the same payload as the `rankheld_get_project_context` tool, as a `text` resource contents entry.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/resources.test.ts
import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldResources } from "../resources";
import type { McpRequestAuth } from "../../auth";

const auth: McpRequestAuth = {
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:project:read"] as never,
  resource: "r",
  tokenId: "t1",
};

describe("registerRankheldResources", () => {
  it("project-context resource returns the project context payload as text", async () => {
    const handlers = {
      rankheld_get_project_context: vi
        .fn()
        .mockResolvedValue({ cuid: "p1", name: "Demo" }),
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldResources(server, auth, { handlers });
    const entry = (
      server as unknown as {
        _registeredResourceTemplates: Record<
          string,
          {
            readCallback: (
              u: URL,
              v: Record<string, string>,
            ) => Promise<unknown>;
          }
        >;
      }
    )._registeredResourceTemplates["project-context"];
    const res = (await entry.readCallback(new URL("project-context://p1"), {
      project_cuid: "p1",
    })) as {
      contents: { text: string }[];
    };
    expect(JSON.parse(res.contents[0].text)).toEqual({
      cuid: "p1",
      name: "Demo",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/resources.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement resources.ts**

```ts
// server/utils/mcp/sdk/resources.ts
import {
  ResourceTemplate,
  type McpServer,
} from "@modelcontextprotocol/sdk/server/mcp.js";

import type { McpRequestAuth } from "../auth";
import { createRankheldMcpToolHandlers } from "../tools/handlers";

type Handlers = ReturnType<typeof createRankheldMcpToolHandlers>;

export function registerRankheldResources(
  server: McpServer,
  auth: McpRequestAuth,
  deps: { handlers?: Handlers } = {},
): void {
  const handlers = deps.handlers ?? createRankheldMcpToolHandlers();

  server.registerResource(
    "project-context",
    new ResourceTemplate("project-context://{project_cuid}", {
      list: undefined,
    }),
    {
      description: "Compact project metadata and metric context.",
      mimeType: "application/json",
    },
    async (uri: URL, variables: Record<string, string | string[]>) => {
      const projectCuid = String(variables.project_cuid);
      const payload = await handlers.rankheld_get_project_context({
        input: { project_cuid: projectCuid },
        auth,
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(payload),
          },
        ],
      };
    },
  );
}
```

> Confirm `ResourceTemplate` + `server.registerResource(name, template, metadata, readCallback)` signature and the `contents[]` entry shape against the installed types.

- [ ] **Step 4: Wire into build-server.ts** (`registerRankheldResources(server, auth);` + import + `resources: {}` capability).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/resources.test.ts` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/sdk/resources.ts server/utils/mcp/sdk/build-server.ts server/utils/mcp/sdk/__tests__/resources.test.ts
git commit -m "feat(mcp): project-context resource"
```

---

## Task 10: Completions (tool-argument autocomplete)

**Files:**

- Modify: `server/utils/mcp/sdk/resources.ts` (attach a `complete` callback for `project_cuid` on the resource template) and/or prompts.
- Test: `server/utils/mcp/sdk/__tests__/completions.test.ts`

**Interfaces:**

- Consumes: `createRankheldMcpToolHandlers().rankheld_list_projects` + `auth`.
- Produces: completion callback returning up to 20 matching project cuids for a partial value.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/completions.test.ts
import { describe, expect, it, vi } from "vitest";
import { buildProjectCuidCompletion } from "../resources";
import type { McpRequestAuth } from "../../auth";

const auth: McpRequestAuth = {
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:project:read"] as never,
  resource: "r",
  tokenId: "t1",
};

describe("buildProjectCuidCompletion", () => {
  it("returns matching cuids filtered by prefix", async () => {
    const handlers = {
      rankheld_list_projects: vi.fn().mockResolvedValue({
        items: [{ cuid: "abc1" }, { cuid: "abd2" }, { cuid: "xyz9" }],
        nextCursor: null,
      }),
    } as never;
    const complete = buildProjectCuidCompletion(auth, { handlers });
    const res = await complete("ab");
    expect(res.values).toEqual(["abc1", "abd2"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/completions.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement `buildProjectCuidCompletion` in resources.ts and attach it**

```ts
// add to server/utils/mcp/sdk/resources.ts
export function buildProjectCuidCompletion(
  auth: McpRequestAuth,
  deps: { handlers?: Handlers } = {},
) {
  const handlers = deps.handlers ?? createRankheldMcpToolHandlers();
  return async (value: string) => {
    const { items } = (await handlers.rankheld_list_projects({
      input: { limit: 100 },
      auth,
    })) as { items: { cuid: string }[] };
    const values = items
      .map((p) => p.cuid)
      .filter((cuid) => cuid.startsWith(value))
      .slice(0, 20);
    return { values };
  };
}
```

Attach it to the `ResourceTemplate` completion for `project_cuid` (replace the template construction):

```ts
    new ResourceTemplate("project-context://{project_cuid}", {
      list: undefined,
      complete: { project_cuid: (value: string) => buildProjectCuidCompletion(auth, deps)(value) },
    }),
```

> Confirm the `ResourceTemplate` `complete` option shape (map of variable → callback) against the installed types; the callback may receive `(value, context)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/completions.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/sdk/resources.ts server/utils/mcp/sdk/__tests__/completions.test.ts
git commit -m "feat(mcp): project_cuid argument completion"
```

---

## Task 11: Progress notifications on analyze_performance

**Files:**

- Modify: `server/utils/mcp/sdk/register-tools.ts` (pass the SDK `extra` through and emit progress for the analyze tool)
- Test: `server/utils/mcp/sdk/__tests__/progress.test.ts`

**Interfaces:**

- The SDK passes an `extra` object (2nd tool-callback arg) carrying `sendNotification` and the client's `progressToken` (if any). When a `progressToken` is present for `rankheld_analyze_performance`, emit at least a start (0/1) and a completion (1/1) progress notification.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/mcp/sdk/__tests__/progress.test.ts
import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldTools } from "../register-tools";
import type { McpRequestAuth } from "../../auth";

const auth: McpRequestAuth = {
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:analysis:read"] as never,
  resource: "r",
  tokenId: "t1",
};

describe("progress on rankheld_analyze_performance", () => {
  it("emits progress notifications when a progressToken is supplied", async () => {
    const handlers = {
      rankheld_analyze_performance: vi
        .fn()
        .mockResolvedValue({ winners: [], losers: [], warnings: [] }),
    } as never;
    const sendNotification = vi.fn().mockResolvedValue(undefined);
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldTools(server, auth, {
      handlers,
      audit: { insertToolInvocationAudit: vi.fn() },
    });
    const cb = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { callback: (a: unknown, extra: unknown) => Promise<unknown> }
        >;
      }
    )._registeredTools["rankheld_analyze_performance"].callback;
    await cb(
      {
        project_cuid: "p1",
        from: "2026-01-01",
        to: "2026-02-01",
        focus: "mixed",
      },
      { sendNotification, _meta: { progressToken: "pt1" } },
    );
    expect(sendNotification).toHaveBeenCalled();
    const kinds = sendNotification.mock.calls.map(
      (c) => (c[0] as { method: string }).method,
    );
    expect(kinds).toContain("notifications/progress");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run server/utils/mcp/sdk/__tests__/progress.test.ts` — Expected: FAIL (no progress emitted yet).

- [ ] **Step 3: Emit progress in the wrapper**

In `register-tools.ts`, change the callback signature to accept `extra` and, for the analyze tool, emit progress around the handler call:

```ts
      async (input: Record<string, unknown>, extra: {
        sendNotification?: (n: unknown) => Promise<void>;
        _meta?: { progressToken?: string | number };
      }) => {
        const progressToken = extra?._meta?.progressToken;
        const emitProgress = async (progress: number, total: number, message: string) => {
          if (progressToken == null || !extra?.sendNotification) return;
          await extra.sendNotification({
            method: "notifications/progress",
            params: { progressToken, progress, total, message },
          }).catch(() => {});
        };
        const requestId = crypto.randomUUID();
        try {
          requireMcpScope(auth.scopes, def.requiredScope);
          if (name === "rankheld_analyze_performance") await emitProgress(0, 1, "Analyzing…");
          const handler = handlers[name];
          const output = await handler({ input, auth });
          if (name === "rankheld_analyze_performance") await emitProgress(1, 1, "Done");
          /* …audit ok… */
          return textResult(output);
        } catch (error) { /* …audit error, return errorResult… */ }
      },
```

Keep the audit/ok and audit/error blocks exactly as in Task 3 (repeated inline; do not factor them away).

> Confirm the `extra` shape (`sendNotification`, `_meta.progressToken`) against `dist/esm/server/mcp.d.ts` (`RequestHandlerExtra`). Method string is `notifications/progress`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run server/utils/mcp/sdk` — Expected: PASS (all sdk tests still green).

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/sdk/register-tools.ts server/utils/mcp/sdk/__tests__/progress.test.ts
git commit -m "feat(mcp): progress notifications for analyze_performance"
```

---

## Task 12: Remove the hand-rolled handler + update legacy tests

**Files:**

- Modify: `server/utils/mcp/server.ts` (delete `RANKHELD_MCP_TOOLS`, `handleMcpJsonRpc`, JSON-RPC types, `MCP_JSON_RPC_NO_RESPONSE`; keep `RANKHELD_MCP_INSTRUCTIONS`).
- Delete/rewrite: `server/api/mcp/__tests__/streamable-http.test.ts`, `server/api/mcp/__tests__/tools-list.test.ts` (they target the removed handler).
- Keep: `server/api/mcp/__tests__/auth.test.ts` if it asserts the 401 challenge via the route (update imports as needed).

- [ ] **Step 1: Grep for remaining importers**

Run: `grep -rn "handleMcpJsonRpc\|RANKHELD_MCP_TOOLS\|isMcpJsonRpcNoResponse\|MCP_JSON_RPC_NO_RESPONSE" server/ | grep -v node_modules`
Expected: only `server/utils/mcp/server.ts` and the two legacy test files.

- [ ] **Step 2: Delete the dead exports from server.ts**

Remove the listed exports; keep only:

```ts
export const RANKHELD_MCP_INSTRUCTIONS =
  "Use Rankheld MCP tools only for the authenticated user's projects. …";
```

(Leave the existing full string intact.)

- [ ] **Step 3: Remove the obsolete tests**

Run:

```bash
git rm server/api/mcp/__tests__/streamable-http.test.ts server/api/mcp/__tests__/tools-list.test.ts
```

Rationale: `tools/list` and streamable behavior are now covered by Task 3 (`register-tools.test.ts`) and Task 7 (e2e).

- [ ] **Step 4: Typecheck + full MCP/OAuth suite**

Run: `pnpm typecheck` — Expected: passes.
Run: `npx vitest run server/utils/mcp server/api/mcp server/api/oauth` — Expected: all pass, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add -A server/utils/mcp/server.ts server/api/mcp/__tests__
git commit -m "refactor(mcp): remove hand-rolled JSON-RPC handler (superseded by SDK)"
```

---

## Task 13: Consent form robustness (kill header fragility)

**Files:**

- Modify: `app/pages/oauth-consent.vue` (submit via `$fetch` so `Origin` is always sent, independent of referrer policy)
- Test: `app/pages/oauth-consent.test.ts` (extend existing)

**Interfaces:**

- The Allow/Deny buttons trigger a `$fetch("/api/oauth/consent", { method: "POST", body })`; on the returned redirect target, navigate with `window.location.assign(...)`. `/api/oauth/consent` already redirects (302) with a `Location`; a `$fetch` will not follow it, so return the location for manual navigation.

> This makes the earlier `nuxt.config.ts` referrer-policy workaround belt-and-suspenders rather than load-bearing. Keep the routeRule — it costs nothing and helps any non-JS fallback.

- [ ] **Step 1: Add a server branch to return the redirect target for fetch clients**

In `server/api/oauth/consent.post.ts`, when the request is a fetch (`X-Requested-With: fetch` or `Accept: application/json`), return `{ redirect: redirect.toString() }` with status 200 instead of `sendRedirect`. Preserve the existing 302 for non-JS form posts.

- [ ] **Step 2: Write the failing component test**

```ts
// app/pages/oauth-consent.test.ts (add case)
import { describe, expect, it, vi } from "vitest";
// Assert the Allow button calls $fetch to /api/oauth/consent with decision=approve
// (mirror the existing test's mounting helper in this file).
it("submits consent via fetch with decision=approve", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ redirect: "http://localhost:5599/callback?code=x" });
  vi.stubGlobal("$fetch", fetchMock);
  // …mount oauth-consent.vue with query params, click Allow…
  // expect(fetchMock).toHaveBeenCalledWith("/api/oauth/consent", expect.objectContaining({ method: "POST" }));
});
```

> Match the existing mount/util pattern already in `app/pages/oauth-consent.test.ts`; do not introduce a new testing harness.

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run app/pages/oauth-consent.test.ts` — Expected: FAIL.

- [ ] **Step 4: Convert the form to a $fetch submit**

Replace the `<form method="post" action="/api/oauth/consent">` with buttons bound to a handler:

```ts
async function submitConsent(decision: "approve" | "deny") {
  const body: Record<string, string> = { decision };
  for (const field of HIDDEN_FIELDS) body[field] = queryString(field);
  const res = await $fetch<{ redirect: string }>("/api/oauth/consent", {
    method: "POST",
    body,
    headers: { "X-Requested-With": "fetch" },
  });
  window.location.assign(res.redirect);
}
```

Buttons: `@click="submitConsent('approve')"` / `@click="submitConsent('deny')"`.

- [ ] **Step 5: Run test + typecheck**

Run: `npx vitest run app/pages/oauth-consent.test.ts server/api/oauth` — Expected: PASS.
Run: `pnpm typecheck` — Expected: passes.

- [ ] **Step 6: Commit**

```bash
git add app/pages/oauth-consent.vue app/pages/oauth-consent.test.ts server/api/oauth/consent.post.ts
git commit -m "fix(mcp): submit OAuth consent via fetch so Origin is always present"
```

---

## Task 14: Deployment docs (sticky routing)

**Files:**

- Create: `docs/mcp/deployment.md`

- [ ] **Step 1: Write the deployment note**

Document: (a) set `MCP_INSTANCE_ID` per container (Coolify env, e.g. the hostname); (b) configure Traefik sticky sessions for `/api/mcp*` keyed on the `Mcp-Session-Id` header so a session's requests always reach its owner instance; (c) the mis-route fallback (404 → client reinitializes) so a single dropped instance degrades gracefully; (d) `REDIS_URL` must be shared across instances.

```markdown
# MCP deployment

## Sticky routing (required for multi-instance)

The MCP transport keeps a session's live SSE stream in-process on the instance
that handled `initialize`. Route by the `Mcp-Session-Id` header so every request
for a session lands on that instance.

Traefik (Coolify labels), illustrative:

- traefik.http.services.aio.loadbalancer.sticky.cookie=false
- Use a header-hash / consistent-hash plugin keyed on `Mcp-Session-Id`, or
  enable cookie stickiness as a fallback (MCP clients that persist cookies).

## Env

- MCP_INSTANCE_ID: unique per container (e.g. $HOSTNAME).
- REDIS_URL: shared across all instances (session records + SSE replay).

## Failure mode

A request that reaches a non-owner instance returns 404; the client
reinitializes and gets a fresh session on the instance it lands on. No data is
lost (tool calls are idempotent per their annotations).
```

- [ ] **Step 2: Commit**

```bash
git add docs/mcp/deployment.md
git commit -m "docs(mcp): sticky-routing + multi-instance deployment notes"
```

---

## Self-Review

**Spec coverage:**

- SDK swap + build config → Task 1. ✓
- Stateful Streamable HTTP transport → Tasks 5, 6. ✓
- Multi-instance (Redis records, EventStore, sticky, mis-route 404) → Tasks 4, 5, 6, 14. ✓
- All 10 tools with Zod in/out + structuredContent → Tasks 2, 3. (Output schema: `structuredContent` is emitted; adding formal `outputSchema` to `registerTool` is optional and can ride on Task 3 if the installed API supports it.) ✓
- `type:"json"` fix → Task 3. ✓
- JSON-RPC error framing / no stack leak → Task 3. ✓
- Auth unchanged, per-request re-verify, owner guard → Tasks 5, 6. ✓
- Prompts, resources, completions, progress → Tasks 8, 9, 10, 11. ✓
- Remove hand-rolled handler → Task 12. ✓
- Consent header-fragility permanent fix → Task 13. ✓
- Testing (unit + e2e) → per-task + Task 7. ✓

**Placeholder scan:** No TBD/TODO. Each SDK-API step carries a "confirm against installed types" note rather than a guess — intentional, since the exact 1.x signatures must be verified in-repo.

**Type consistency:** `McpRequestAuth`, `SessionManager`, `Handlers`, `RankheldToolName`, `buildRankheldMcpServer`, `createSessionManager`, `handleMcpRequest`, `createRedisEventStore`, `buildProjectCuidCompletion` are used with consistent names/signatures across tasks.

**Known verification points (not gaps — confirm during implementation):** exact SDK signatures for `registerTool` / `registerPrompt` / `registerResource` / `ResourceTemplate` / `StreamableHTTPServerTransport` / `EventStore` / `RequestHandlerExtra`, and the private `_registeredTools` field used in unit tests (swap to `InMemoryTransport` + `Client` if it differs).
