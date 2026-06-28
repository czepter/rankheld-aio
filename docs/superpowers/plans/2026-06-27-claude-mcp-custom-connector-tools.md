# Claude MCP Custom Connector Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Rankheld remote MCP connector complete Claude's MCP lifecycle and expose authenticated tools instead of showing "Dieser Konnektor hat keine Tools verfuegbar."

**Architecture:** Keep the existing Nitro JSON-RPC endpoint and OAuth/DCR flow. Add an explicit "no JSON-RPC response" result for MCP notifications, map it to HTTP 202 in the POST route, then harden tool discovery and OAuth scope handling with focused tests. Do not start local dev servers; verify with unit tests and already running deployed services only.

**Tech Stack:** Nuxt/Nitro h3 routes, TypeScript, Vitest, MCP JSON-RPC over Streamable HTTP, OAuth authorization code + PKCE with Dynamic Client Registration.

---

## File Structure

- Modify: `server/utils/mcp/server.ts`
  - Owns JSON-RPC method handling and tool-list shaping.
  - Adds a typed no-response sentinel for JSON-RPC notifications.
- Modify: `server/api/mcp/index.post.ts`
  - Maps the no-response sentinel to an HTTP 202 empty response.
- Modify: `server/api/mcp/__tests__/tools-list.test.ts`
  - Covers MCP lifecycle notification handling and scope-aware tool discovery.
- Create: `server/api/mcp/__tests__/streamable-http.test.ts`
  - Covers the Nitro POST route status mapping for notifications.
- Modify: `server/utils/mcp/oauth.ts`
  - Adds requested-scope validation against registered client scopes.
- Modify: `server/api/oauth/authorize.get.ts`
  - Uses the requested-scope resolver before issuing authorization codes.
- Modify: `server/api/oauth/__tests__/register.test.ts`
  - Covers unknown scope rejection and requested-scope subset validation.
- Modify: `docs/architecture/mcp-client-setup.md`
  - Clarifies Claude Custom Connector setup and expected reconnect behavior.

---

### Task 1: Reproduce Claude Lifecycle Failure With a Failing Unit Test

**Files:**
- Modify: `server/api/mcp/__tests__/tools-list.test.ts`

- [ ] **Step 1: Add the failing notification test**

Add this import update at the top of `server/api/mcp/__tests__/tools-list.test.ts`:

```ts
import {
  MCP_JSON_RPC_NO_RESPONSE,
  handleMcpJsonRpc,
} from "#server/utils/mcp/server";
```

Replace the existing single import:

```ts
import { handleMcpJsonRpc } from "#server/utils/mcp/server";
```

with the multi-line import above.

Add this test inside `describe("MCP JSON-RPC skeleton", () => { ... })`, immediately after the existing `lists registered tools for a valid token` test:

```ts
  it("accepts the initialized lifecycle notification without a JSON-RPC response", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      await createAuth(["rankheld:project:read"]),
    );

    expect(result).toBe(MCP_JSON_RPC_NO_RESPONSE);
  });
```

- [ ] **Step 2: Run the focused test and confirm it fails**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts
```

Expected: FAIL because `MCP_JSON_RPC_NO_RESPONSE` is not exported, or because `notifications/initialized` currently throws `Unsupported MCP method: notifications/initialized`.

---

### Task 2: Implement JSON-RPC Notification No-Response Handling

**Files:**
- Modify: `server/utils/mcp/server.ts`
- Test: `server/api/mcp/__tests__/tools-list.test.ts`

- [ ] **Step 1: Add a notification sentinel and helper**

In `server/utils/mcp/server.ts`, after the `JsonRpcRequest` type, add:

```ts
export const MCP_JSON_RPC_NO_RESPONSE = Symbol("mcp-json-rpc-no-response");

export type McpJsonRpcNoResponse = typeof MCP_JSON_RPC_NO_RESPONSE;

export function isMcpJsonRpcNoResponse(
  response: unknown,
): response is McpJsonRpcNoResponse {
  return response === MCP_JSON_RPC_NO_RESPONSE;
}

function isJsonRpcNotification(request: JsonRpcRequest) {
  return request.id === undefined && typeof request.method === "string";
}
```

- [ ] **Step 2: Return the sentinel for notifications**

In `handleMcpJsonRpc`, after bearer auth succeeds and before the `initialize` branch, add:

```ts
  if (isJsonRpcNotification(request)) {
    return MCP_JSON_RPC_NO_RESPONSE;
  }
```

The top of `handleMcpJsonRpc` should read:

```ts
export async function handleMcpJsonRpc(
  request: JsonRpcRequest,
  options: McpHandlerOptions,
) {
  const auth = await requireMcpBearerAuth(
    options.authorization,
    options.store,
    options.tokenOptions,
    options.metadataUrl,
  );

  if (isJsonRpcNotification(request)) {
    return MCP_JSON_RPC_NO_RESPONSE;
  }

  if (request.method === "initialize") {
```

This keeps authentication required for protected MCP POSTs, but prevents JSON-RPC error responses for notifications.

- [ ] **Step 3: Run the focused MCP JSON-RPC tests**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit the lifecycle utility change**

Run:

```bash
rtk git add server/utils/mcp/server.ts server/api/mcp/__tests__/tools-list.test.ts
rtk git commit -m "fix: accept mcp lifecycle notifications"
```

Expected: commit succeeds with only these two files staged.

---

### Task 3: Map MCP Notifications to HTTP 202 in the POST Route

**Files:**
- Modify: `server/api/mcp/index.post.ts`
- Create: `server/api/mcp/__tests__/streamable-http.test.ts`

- [ ] **Step 1: Add the failing route-level test**

Create `server/api/mcp/__tests__/streamable-http.test.ts` with:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const issuer = "https://rankheld.example.com";

const mocks = vi.hoisted(() => ({
  noResponse: Symbol("mcp-json-rpc-no-response"),
  createPostgresMcpOAuthStore: vi.fn(() => ({ kind: "store" })),
  createRankheldMcpToolHandlers: vi.fn(() => ({ kind: "handlers" })),
  getMcpTokenIssuerOptions: vi.fn(() => ({ kind: "token-options" })),
  handleMcpJsonRpc: vi.fn(),
  isMcpJsonRpcNoResponse: vi.fn(),
  sendNoContent: vi.fn(
    (event: { responseStatus?: number }, statusCode: number) => {
      event.responseStatus = statusCode;
      return undefined;
    },
  ),
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: mocks.createPostgresMcpOAuthStore,
}));

vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: mocks.getMcpTokenIssuerOptions,
}));

vi.mock("#server/utils/mcp/server", () => ({
  handleMcpJsonRpc: mocks.handleMcpJsonRpc,
  isMcpJsonRpcNoResponse: mocks.isMcpJsonRpcNoResponse,
}));

vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: mocks.createRankheldMcpToolHandlers,
}));

function createEvent(body: unknown) {
  return {
    body,
    headers: new Headers([["authorization", "Bearer token_1"]]),
    responseHeaders: {} as Record<string, string>,
    responseStatus: undefined as number | undefined,
  };
}

function createHttpError(input: { message?: string; statusCode: number }) {
  return Object.assign(new Error(input.message), input);
}

async function loadHandler() {
  vi.resetModules();
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { betterAuthUrl: issuer },
  }));
  vi.stubGlobal("readBody", async (event: { body: unknown }) => event.body);
  vi.stubGlobal("getHeader", (event: { headers: Headers }, name: string) =>
    event.headers.get(name),
  );
  vi.stubGlobal("sendNoContent", mocks.sendNoContent);
  vi.stubGlobal(
    "setHeader",
    (
      event: { responseHeaders: Record<string, string> },
      key: string,
      value: string,
    ) => {
      event.responseHeaders[key] = value;
    },
  );
  vi.stubGlobal("createError", createHttpError);

  const endpoint = await import("../index.post");
  return endpoint.default as (event: ReturnType<typeof createEvent>) => unknown;
}

describe("POST /api/mcp streamable HTTP behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handleMcpJsonRpc.mockResolvedValue(mocks.noResponse);
    mocks.isMcpJsonRpcNoResponse.mockImplementation(
      (response) => response === mocks.noResponse,
    );
  });

  it("returns HTTP 202 with no body for JSON-RPC notifications", async () => {
    const handler = await loadHandler();
    const event = createEvent(
      { jsonrpc: "2.0", method: "notifications/initialized" },
    );

    const result = await handler(event);

    expect(result).toBeUndefined();
    expect(event.responseStatus).toBe(202);
    expect(mocks.sendNoContent).toHaveBeenCalledWith(event, 202);
    expect(mocks.handleMcpJsonRpc).toHaveBeenCalledWith(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      expect.objectContaining({
        authorization: "Bearer token_1",
        metadataUrl:
          "https://rankheld.example.com/.well-known/oauth-protected-resource",
      }),
    );
  });
});
```

- [ ] **Step 2: Run the route test and confirm it fails**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/streamable-http.test.ts
```

Expected: FAIL because `index.post.ts` returns the sentinel instead of calling `sendNoContent(event, 202)`.

- [ ] **Step 3: Update the POST route to return 202 for no-response results**

In `server/api/mcp/index.post.ts`, update the import from `#server/utils/mcp/server`:

```ts
import {
  handleMcpJsonRpc,
  isMcpJsonRpcNoResponse,
} from "#server/utils/mcp/server";
```

Replace the current `return await handleMcpJsonRpc(...)` block with:

```ts
    const response = await handleMcpJsonRpc(await readBody(event), {
      authorization: getHeader(event, "authorization") ?? undefined,
      store: createPostgresMcpOAuthStore(),
      tokenOptions: getMcpTokenIssuerOptions(config),
      metadataUrl: protectedResourceMetadataUrl(baseUrl),
      toolHandlers: createRankheldMcpToolHandlers(),
    });

    if (isMcpJsonRpcNoResponse(response)) {
      return sendNoContent(event, 202);
    }

    return response;
```

- [ ] **Step 4: Run route and utility tests**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts server/api/mcp/__tests__/streamable-http.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit the route mapping**

Run:

```bash
rtk git add server/api/mcp/index.post.ts server/api/mcp/__tests__/streamable-http.test.ts
rtk git commit -m "fix: return no content for mcp notifications"
```

Expected: commit succeeds with only the route and route test staged.

---

### Task 4: Make Tool Discovery Match Granted Scopes

**Files:**
- Modify: `server/utils/mcp/server.ts`
- Modify: `server/api/mcp/__tests__/tools-list.test.ts`

- [ ] **Step 1: Add scope-aware tool-list tests**

In `server/api/mcp/__tests__/tools-list.test.ts`, replace the first test body:

```ts
  it("lists registered tools for a valid token", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      await createAuth(["rankheld:project:read"]),
    );

    expect(result).toMatchObject({ jsonrpc: "2.0", id: 1 });
    expect(
      result.result.tools.map((tool: { name: string }) => tool.name),
    ).toContain("rankheld_list_projects");
  });
```

with:

```ts
  it("lists only tools allowed by the access token scopes", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      await createAuth(["rankheld:project:read"]),
    );

    expect(result).toMatchObject({ jsonrpc: "2.0", id: 1 });
    const toolNames = result.result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(toolNames).toContain("rankheld_list_projects");
    expect(toolNames).toContain("rankheld_get_project_context");
    expect(toolNames).not.toContain("rankheld_create_annotation");
    expect(toolNames).not.toContain("rankheld_set_keyword_target_page");
  });
```

Update the keyword selector test to request the keyword write scope:

```ts
  it("advertises keyword target page keyword selector requirements", async () => {
    const result = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 5, method: "tools/list" },
      await createAuth(["rankheld:keyword:write"]),
    );
```

- [ ] **Step 2: Run the test and confirm it fails**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts
```

Expected: FAIL because `tools/list` currently returns all registered tools, including tools whose required scope is not present in the access token.

- [ ] **Step 3: Add scoped tool-list shaping**

In `server/utils/mcp/server.ts`, after `toolForName`, add:

```ts
function toolsForScopes(scopes: McpScope[]) {
  const grantedScopes = new Set(scopes);
  return RANKHELD_MCP_TOOLS.filter((tool) =>
    grantedScopes.has(tool.requiredScope),
  ).map(({ requiredScope: _scope, ...tool }) => tool);
}
```

Replace the current `tools/list` result:

```ts
        tools: RANKHELD_MCP_TOOLS.map(
          ({ requiredScope: _scope, ...tool }) => tool,
        ),
```

with:

```ts
        tools: toolsForScopes(auth.scopes),
```

- [ ] **Step 4: Run focused MCP tests**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts server/api/mcp/__tests__/streamable-http.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit the scoped discovery change**

Run:

```bash
rtk git add server/utils/mcp/server.ts server/api/mcp/__tests__/tools-list.test.ts
rtk git commit -m "fix: scope mcp tool discovery"
```

Expected: commit succeeds with only the server utility and JSON-RPC tests staged.

---

### Task 5: Validate OAuth Requested Scopes Against Registered Client Scopes

**Files:**
- Modify: `server/utils/mcp/oauth.ts`
- Modify: `server/api/oauth/authorize.get.ts`
- Modify: `server/api/oauth/__tests__/register.test.ts`

- [ ] **Step 1: Add failing scope validation tests**

In `server/api/oauth/__tests__/register.test.ts`, update the import:

```ts
import {
  createMemoryMcpOAuthStore,
  registerMcpClient,
  resolveMcpRequestedScope,
} from "#server/utils/mcp/oauth";
```

Add these tests inside `describe("MCP OAuth dynamic client registration", () => { ... })`:

```ts
  it("rejects unsupported scopes during dynamic registration", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      registerMcpClient(
        {
          client_name: "Bad Scope Client",
          redirect_uris: ["https://client.example.com/callback"],
          scope: "rankheld:project:read rankheld:admin",
        },
        store,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Unsupported scope: rankheld:admin",
    });
  });

  it("keeps requested authorization scopes within registered client scopes", () => {
    expect(
      resolveMcpRequestedScope(
        "rankheld:project:read",
        "rankheld:project:read offline_access",
      ),
    ).toBe("rankheld:project:read");

    expect(() =>
      resolveMcpRequestedScope(
        "rankheld:keyword:write",
        "rankheld:project:read offline_access",
      ),
    ).toThrow(
      "Scope is not registered for this OAuth client: rankheld:keyword:write",
    );
  });
```

- [ ] **Step 2: Run the OAuth registration tests and confirm they fail**

Run:

```bash
rtk pnpm test server/api/oauth/__tests__/register.test.ts
```

Expected: FAIL because `resolveMcpRequestedScope` is not exported.

- [ ] **Step 3: Add the requested-scope resolver**

In `server/utils/mcp/oauth.ts`, after `assertKnownScopes`, add:

```ts
export function resolveMcpRequestedScope(
  requestedScope: string | undefined,
  registeredScope: string,
) {
  const registered = new Set(
    assertKnownScopes(registeredScope).split(/\s+/).filter(Boolean),
  );
  const requested = assertKnownScopes(
    typeof requestedScope === "string" && requestedScope.trim()
      ? requestedScope
      : registeredScope,
  )
    .split(/\s+/)
    .filter(Boolean);

  for (const scope of requested) {
    if (!registered.has(scope)) {
      throw oauthError(
        400,
        `Scope is not registered for this OAuth client: ${scope}`,
      );
    }
  }

  return requested.join(" ");
}
```

- [ ] **Step 4: Use the resolver in authorization code issuance**

In `server/api/oauth/authorize.get.ts`, update the import from `#server/utils/mcp/oauth-store` area by adding:

```ts
import { resolveMcpRequestedScope } from "#server/utils/mcp/oauth";
```

Replace:

```ts
  const scope = queryString(query, "scope") ?? client.scope;
```

with:

```ts
  const scope = resolveMcpRequestedScope(
    queryString(query, "scope"),
    client.scope,
  );
```

- [ ] **Step 5: Run OAuth tests**

Run:

```bash
rtk pnpm test server/api/oauth/__tests__/register.test.ts server/api/oauth/__tests__/token.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit OAuth scope validation**

Run:

```bash
rtk git add server/utils/mcp/oauth.ts server/api/oauth/authorize.get.ts server/api/oauth/__tests__/register.test.ts
rtk git commit -m "fix: validate mcp oauth requested scopes"
```

Expected: commit succeeds with only OAuth files staged.

---

### Task 6: Document Claude Custom Connector Reconnect Procedure

**Files:**
- Modify: `docs/architecture/mcp-client-setup.md`
- Test: `server/utils/mcp/__tests__/client-setup-doc.test.ts`

- [ ] **Step 1: Add documentation expectations**

In `server/utils/mcp/__tests__/client-setup-doc.test.ts`, add this test after the existing ChatGPT app OAuth setup test:

```ts
  it("documents Claude Custom Connector OAuth setup", () => {
    expect(setupGuide).toContain("## Claude Custom Connector");
    expect(setupGuide).toContain("URL: `https://aio.rankheld.de/api/mcp`");
    expect(setupGuide).toContain("Do not configure a static Authorization header");
    expect(setupGuide).toContain("disconnect and reconnect the connector");
  });
```

- [ ] **Step 2: Run the doc test and confirm it fails**

Run:

```bash
rtk pnpm test server/utils/mcp/__tests__/client-setup-doc.test.ts
```

Expected: FAIL because the Claude Custom Connector section does not exist yet.

- [ ] **Step 3: Add the Claude Custom Connector section**

In `docs/architecture/mcp-client-setup.md`, insert this section after the `## ChatGPT Apps` section:

```md
## Claude Custom Connector

Use Claude's Custom Connector UI for the hosted remote MCP server:

- URL: `https://aio.rankheld.de/api/mcp`
- Authentication: OAuth through the server metadata advertised by the MCP endpoint
- Dynamic Client Registration: enabled through `https://aio.rankheld.de/api/oauth/register`
- Authorization URL: discovered as `https://aio.rankheld.de/api/oauth/authorize`
- Token URL: discovered as `https://aio.rankheld.de/api/oauth/token`
- Resource: `https://aio.rankheld.de/api/mcp`

Do not configure a static Authorization header for Claude Custom Connector. Static
Bearer headers are only for local command-based bridges or short-lived test
clients. If Claude previously showed "Dieser Konnektor hat keine Tools
verfuegbar", disconnect and reconnect the connector after the lifecycle fix is
deployed so Claude repeats `initialize`, `notifications/initialized`, and
`tools/list`.
```

- [ ] **Step 4: Run the doc test**

Run:

```bash
rtk pnpm test server/utils/mcp/__tests__/client-setup-doc.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit docs**

Run:

```bash
rtk git add docs/architecture/mcp-client-setup.md server/utils/mcp/__tests__/client-setup-doc.test.ts
rtk git commit -m "docs: clarify claude mcp connector setup"
```

Expected: commit succeeds with only docs and docs-test files staged.

---

### Task 7: Full Verification Without Starting Local Runtime Instances

**Files:**
- Verify only; no file edits.

- [ ] **Step 1: Run focused MCP and OAuth tests**

Run:

```bash
rtk pnpm test server/api/mcp/__tests__/tools-list.test.ts server/api/mcp/__tests__/streamable-http.test.ts server/api/oauth/__tests__/register.test.ts server/api/oauth/__tests__/token.test.ts server/utils/mcp/__tests__/client-setup-doc.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run all MCP-related tests**

Run:

```bash
rtk pnpm test server/utils/mcp server/api/oauth server/api/mcp
```

Expected: PASS.

- [ ] **Step 3: Run typecheck**

Run:

```bash
rtk pnpm typecheck
```

Expected: PASS.

- [ ] **Step 4: Confirm unauthenticated deployed endpoint still advertises OAuth metadata**

Run against the already running deployed service:

```bash
rtk curl -i -sS https://aio.rankheld.de/api/mcp
```

Expected response includes:

```http
HTTP/2 401
www-authenticate: Bearer resource_metadata="https://aio.rankheld.de/.well-known/oauth-protected-resource"
```

Run:

```bash
rtk curl -sS https://aio.rankheld.de/.well-known/oauth-protected-resource
```

Expected JSON includes:

```json
{
  "resource": "https://aio.rankheld.de/api/mcp",
  "authorization_servers": ["https://aio.rankheld.de"],
  "bearer_methods_supported": ["header"]
}
```

- [ ] **Step 5: Verify Claude after deployment**

After the changed branch is deployed to `https://aio.rankheld.de`, use Claude's Connector UI:

1. Open Claude connectors.
2. Select `Rankheld`.
3. Click `Trennen`.
4. Add/connect the custom connector again with URL `https://aio.rankheld.de/api/mcp`.
5. Complete the Rankheld OAuth login/authorization flow.
6. Open the Rankheld connector detail panel.

Expected: Claude no longer shows "Dieser Konnektor hat keine Tools verfuegbar." At minimum, the connector exposes `rankheld_list_projects` and `rankheld_get_project_context` for `rankheld:project:read`; with broader granted scopes, it also exposes analysis, annotation, context, and keyword target-page tools.

- [ ] **Step 6: Final commit status check**

Run:

```bash
rtk git status --short
```

Expected: no uncommitted files from this implementation remain. Pre-existing unrelated worktree changes may remain and must not be reverted.

---

## Self-Review Notes

- Root symptom coverage: Task 1 and Task 3 cover the likely Claude failure point: `initialize` followed by `notifications/initialized`.
- Protocol behavior: JSON-RPC notifications receive no JSON-RPC body and the HTTP route returns 202.
- Security coverage: Task 5 prevents authorization requests from expanding beyond registered OAuth client scopes.
- Tool UX coverage: Task 4 prevents Claude from seeing tools the token cannot call.
- Workspace rule coverage: Verification uses tests and already running deployed services only; no dev server, Docker container, or app runtime is started.
