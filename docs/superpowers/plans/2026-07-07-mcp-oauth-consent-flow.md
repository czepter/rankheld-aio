# MCP OAuth Consent Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an explicit user-facing consent screen before Rankheld's MCP OAuth authorization server issues an authorization code, plus the supporting security hardening (scope validation, origin-verified client trust badges, consent revocation) identified in `docs/superpowers/specs/2026-07-07-mcp-oauth-consent-design.md`.

**Architecture:** Extract shared `validateAuthorizationRequest`/`issueAuthorizationCode` helpers in `server/utils/mcp/oauth.ts` so both the "already consented" fast path and the new post-consent path mint codes through one function. A new DB-backed consent table (already migrated in `0021_mcp_oauth.sql`, just unused) tracks grants; a new Nuxt page renders the screen as a plain HTML `<form>` POST (no JS/fetch) so the browser's native cross-origin redirect handling carries the user to the MCP client's callback without CORS complications.

**Tech Stack:** Nuxt 3/Nitro, Drizzle ORM (Postgres), Vitest, Vue 3 `<script setup>`, existing shadcn-derived UI components (`Card`, `Button`, `Field`, `Input`) via Nuxt auto-import.

## Global Constraints

- Follow the hand-written migration workflow: `db:generate` is broken in this repo (frozen snapshots). Write the `.sql` file and the `_journal.json` entry by hand.
- `#server/...` is the import alias used throughout `server/utils/mcp/` and `server/api/oauth/` — use it, not `~~/server/...`.
- The `oauth-consent.vue` page and the "Connected clients" card stay English-only, matching the existing un-localized convention in `app/pages/account/mcp/index.vue` and `setup.vue` (this app's `$t()` i18n is used elsewhere, e.g. `login.vue`, but the MCP subtree is intentionally technical/English-only — don't introduce i18n keys here).
- Never mutate a consent row's scope in place — revoke the old row, insert a new one. `revoked_at` is the audit trail.
- All new OAuth-surface errors go through `oauthError()`/`toOAuthErrorResponse()` (`server/utils/mcp/oauth-error.ts`), matching the existing `token.post.ts`/`register.post.ts` pattern — never a bare `createError` on the OAuth JSON endpoints.

---

### Task 1: Add `verified_origin` column to `mcp_oauth_clients`

**Files:**
- Modify: `server/db/schema.postgres.ts:326-356` (the `mcpOauthClients` table)
- Create: `server/db/migrations/postgres/0023_mcp_oauth_verified_origin.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`

**Interfaces:**
- Produces: `mcpOauthClients.verifiedOrigin` column (`text`, nullable), available to every later task that reads/writes client rows.

- [ ] **Step 1: Write the migration SQL**

Create `server/db/migrations/postgres/0023_mcp_oauth_verified_origin.sql`:

```sql
ALTER TABLE "mcp_oauth_clients" ADD COLUMN "verified_origin" text;
```

- [ ] **Step 2: Add the journal entry**

Open `server/db/migrations/postgres/meta/_journal.json` and add a new entry to the `entries` array, after the `0022_annotation_timeline_target_indexes` entry:

```json
    {
      "idx": 23,
      "version": "7",
      "when": 1782600000000,
      "tag": "0023_mcp_oauth_verified_origin",
      "breakpoints": true
    }
```

- [ ] **Step 3: Update the Drizzle schema**

In `server/db/schema.postgres.ts`, inside the `mcpOauthClients` table definition, add the column right after `clientName`:

```ts
    clientName: text("client_name").notNull(),
    verifiedOrigin: text("verified_origin"),
```

- [ ] **Step 4: Apply the migration to the local dev database**

Run: `rtk pnpm exec drizzle-kit migrate` (or the project's existing migrate command — check `package.json` `db:migrate` script and use that if present)

Expected: no errors, `mcp_oauth_clients` now has a `verified_origin` column.

- [ ] **Step 5: Commit**

```bash
git add server/db/schema.postgres.ts server/db/migrations/postgres/0023_mcp_oauth_verified_origin.sql server/db/migrations/postgres/meta/_journal.json
git commit -m "feat(mcp): add verified_origin column to mcp_oauth_clients"
```

---

### Task 2: Known-client origin registry

**Files:**
- Create: `server/utils/mcp/known-clients.ts`
- Create: `server/utils/mcp/__tests__/known-clients.test.ts`

**Interfaces:**
- Produces: `matchKnownOrigin(value: string | undefined): string | null` — used by Task 5 (`register.post.ts`).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";

import { matchKnownOrigin } from "#server/utils/mcp/known-clients";

describe("matchKnownOrigin", () => {
  it("matches a known origin header exactly", () => {
    expect(matchKnownOrigin("https://claude.ai")).toBe("Claude");
  });

  it("matches a known origin from a full referer URL with a path", () => {
    expect(matchKnownOrigin("https://claude.ai/some/path?x=1")).toBe(
      "Claude",
    );
  });

  it("does not match on substring", () => {
    expect(matchKnownOrigin("https://not-claude.ai.evil.com")).toBeNull();
    expect(matchKnownOrigin("https://evil.com/?redirect=claude.ai")).toBeNull();
  });

  it("returns null for unknown, missing, or malformed values", () => {
    expect(matchKnownOrigin("https://unknown-client.example.com")).toBeNull();
    expect(matchKnownOrigin(undefined)).toBeNull();
    expect(matchKnownOrigin("not a url")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/known-clients.test.ts`
Expected: FAIL — `known-clients.ts` does not exist.

- [ ] **Step 3: Write the implementation**

Create `server/utils/mcp/known-clients.ts`:

```ts
// Static allow-list of MCP client origins we can positively identify at
// Dynamic Client Registration time. Anyone can self-register a client with
// any client_name (RFC 7591 public DCR has no identity check), so this is
// the only trust signal the consent screen can show that isn't attacker
// controlled. Extend as new first-party MCP clients show up.
const KNOWN_MCP_CLIENT_ORIGINS: Record<string, string> = {
  "https://claude.ai": "Claude",
  "https://chatgpt.com": "ChatGPT",
  "https://platform.openai.com": "OpenAI Platform",
};

export function matchKnownOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return KNOWN_MCP_CLIENT_ORIGINS[new URL(value).origin] ?? null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/known-clients.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add server/utils/mcp/known-clients.ts server/utils/mcp/__tests__/known-clients.test.ts
git commit -m "feat(mcp): add known MCP client origin registry"
```

---

### Task 3: `validateAuthorizationRequest` and `issueAuthorizationCode` in `oauth.ts`

**Files:**
- Modify: `server/utils/mcp/oauth.ts`
- Create: `server/utils/mcp/__tests__/oauth.test.ts`

**Interfaces:**
- Consumes: `McpOAuthStore.findClient`, `McpOAuthStore.createAuthorizationCode` (existing), `oauthError` from `./oauth-error` (existing).
- Produces:
  - `type AuthorizationRequestParams = { responseType?: string; clientId?: string; redirectUri?: string; codeChallenge?: string; codeChallengeMethod?: string; state?: string; scope?: string; resource?: string; prompt?: string }`
  - `type ValidatedAuthorizationRequest = { client: McpOAuthClientRecord; clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod: string; state: string | undefined; scope: string; resource: string; forceConsent: boolean }`
  - `async function validateAuthorizationRequest(params: AuthorizationRequestParams, store: McpOAuthStore, tokenOptions: McpTokenIssuerOptions): Promise<ValidatedAuthorizationRequest>` — throws `oauthError(400, "invalid_request" | "invalid_client" | "invalid_scope", ...)`.
  - `type IssueAuthorizationCodeInput = { userId: string; clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod: string; resource: string; scope: string; consentId: number | null }`
  - `async function issueAuthorizationCode(input: IssueAuthorizationCodeInput, store: McpOAuthStore): Promise<string>` — returns the raw (unhashed) code.
  - `McpOAuthClientRecord` gains `verifiedOrigin: string | null`.
  - `registerMcpClient(body, store, verifiedOrigin?: string | null)` — new optional third parameter (defaults to `null`), passed through to `store.createClient`.

- [ ] **Step 1: Write the failing tests**

Create `server/utils/mcp/__tests__/oauth.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import {
  createMemoryMcpOAuthStore,
  issueAuthorizationCode,
  registerMcpClient,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";

const issuer = "https://rankheld.example.com";
const resource = "https://rankheld.example.com/api/mcp";
const secret = "test-secret-with-at-least-32-characters";
const tokenOptions = { issuer, audience: resource, secret };

async function registeredClient(store: ReturnType<typeof createMemoryMcpOAuthStore>) {
  return registerMcpClient(
    {
      client_name: "Codex",
      redirect_uris: ["http://localhost:5555/callback"],
      scope: "rankheld:project:read offline_access",
    },
    store,
    "Codex Verified",
  );
}

describe("validateAuthorizationRequest", () => {
  it("accepts a well-formed request for a registered client", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const result = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        scope: "rankheld:project:read",
        resource,
      },
      store,
      tokenOptions,
    );

    expect(result.clientId).toBe(client.client_id);
    expect(result.scope).toBe("rankheld:project:read");
    expect(result.forceConsent).toBe(false);
    expect(result.client.verifiedOrigin).toBe("Codex Verified");
  });

  it("sets forceConsent when prompt=consent is present", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const result = await validateAuthorizationRequest(
      {
        responseType: "code",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        resource,
        prompt: "consent",
      },
      store,
      tokenOptions,
    );

    expect(result.forceConsent).toBe(true);
  });

  it("rejects a scope the client did not register", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    await expect(
      validateAuthorizationRequest(
        {
          responseType: "code",
          clientId: client.client_id,
          redirectUri: "http://localhost:5555/callback",
          codeChallenge: "abc",
          codeChallengeMethod: "S256",
          scope: "rankheld:annotation:write",
          resource,
        },
        store,
        tokenOptions,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_scope" });
  });

  it("rejects an unknown client", async () => {
    const store = createMemoryMcpOAuthStore();

    await expect(
      validateAuthorizationRequest(
        {
          responseType: "code",
          clientId: "does-not-exist",
          redirectUri: "http://localhost:5555/callback",
          codeChallenge: "abc",
          codeChallengeMethod: "S256",
          resource,
        },
        store,
        tokenOptions,
      ),
    ).rejects.toMatchObject({ statusCode: 400, oauthError: "invalid_client" });
  });
});

describe("issueAuthorizationCode", () => {
  it("creates a redeemable authorization code bound to the given consent", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registeredClient(store);

    const code = await issueAuthorizationCode(
      {
        userId: "user_1",
        clientId: client.client_id,
        redirectUri: "http://localhost:5555/callback",
        codeChallenge: "abc",
        codeChallengeMethod: "S256",
        resource,
        scope: "rankheld:project:read",
        consentId: 42,
      },
      store,
    );

    expect(typeof code).toBe("string");
    expect(code.length).toBeGreaterThan(10);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/oauth.test.ts`
Expected: FAIL — `validateAuthorizationRequest`/`issueAuthorizationCode` are not exported.

- [ ] **Step 3: Implement in `server/utils/mcp/oauth.ts`**

Add `verifiedOrigin` to `McpOAuthClientRecord` (after `clientId`):

```ts
export type McpOAuthClientRecord = {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  verifiedOrigin: string | null;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  scope: string;
  tokenEndpointAuthMethod: string;
  createdByUserId: string | null;
  revokedAt?: Date | null;
};
```

Update `registerMcpClient` to accept and pass through `verifiedOrigin`:

```ts
export async function registerMcpClient(
  body: RegisterClientRequest,
  store: McpOAuthStore,
  verifiedOrigin: string | null = null,
) {
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
    throw oauthError(400, "invalid_request", "redirect_uris is required");
  }

  const redirectUris = body.redirect_uris.map(validateRedirectUri);
  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim()
      : "Rankheld MCP Client";
  const scope = assertKnownScopes(
    typeof body.scope === "string" && body.scope.trim()
      ? body.scope
      : "rankheld:project:read",
  );
  const hasTokenEndpointAuthMethod = Object.prototype.hasOwnProperty.call(
    body,
    "token_endpoint_auth_method",
  );
  if (
    hasTokenEndpointAuthMethod &&
    body.token_endpoint_auth_method !== "none"
  ) {
    throw oauthError(
      400,
      "invalid_client",
      "Only public-client token endpoint authentication is supported",
    );
  }

  const tokenEndpointAuthMethod = "none";

  const clientId = `mcp_${createOpaqueToken(18)}`;
  await store.createClient({
    clientId,
    clientSecretHash: null,
    clientName,
    verifiedOrigin,
    redirectUris,
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope,
    tokenEndpointAuthMethod,
    createdByUserId: null,
  });

  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope,
    token_endpoint_auth_method: tokenEndpointAuthMethod,
  };
}
```

Add the new types and functions after `assertCodeUsable` (before `buildTokenResponse`):

```ts
export type AuthorizationRequestParams = {
  responseType?: string;
  clientId?: string;
  redirectUri?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  state?: string;
  scope?: string;
  resource?: string;
  prompt?: string;
};

export type ValidatedAuthorizationRequest = {
  client: McpOAuthClientRecord;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string | undefined;
  scope: string;
  resource: string;
  forceConsent: boolean;
};

export async function validateAuthorizationRequest(
  params: AuthorizationRequestParams,
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
): Promise<ValidatedAuthorizationRequest> {
  const resource = params.resource ?? tokenOptions.audience;

  if (
    params.responseType !== "code" ||
    !params.clientId ||
    !params.redirectUri ||
    !params.codeChallenge ||
    params.codeChallengeMethod !== "S256" ||
    resource !== tokenOptions.audience
  ) {
    throw oauthError(400, "invalid_request", "Invalid authorization request");
  }

  const client = await store.findClient(params.clientId);
  if (
    !client ||
    client.revokedAt ||
    !client.redirectUris.includes(params.redirectUri)
  ) {
    throw oauthError(400, "invalid_client", "Invalid OAuth client");
  }

  const requestedScope = params.scope ?? client.scope;
  const registeredScopes = new Set(client.scope.split(/\s+/).filter(Boolean));
  for (const item of requestedScope.split(/\s+/).filter(Boolean)) {
    if (!registeredScopes.has(item)) {
      throw oauthError(
        400,
        "invalid_scope",
        `Scope not registered for client: ${item}`,
      );
    }
  }

  return {
    client,
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    state: params.state,
    scope: requestedScope,
    resource,
    forceConsent: params.prompt === "consent",
  };
}

export type IssueAuthorizationCodeInput = {
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  scope: string;
  consentId: number | null;
};

export async function issueAuthorizationCode(
  input: IssueAuthorizationCodeInput,
  store: McpOAuthStore,
): Promise<string> {
  const code = createOpaqueToken();
  await store.createAuthorizationCode({
    codeHash: hashToken(code),
    clientId: input.clientId,
    userId: input.userId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: input.codeChallengeMethod,
    resource: input.resource,
    scope: input.scope,
    consentId: input.consentId,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  return code;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/oauth.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Run the full existing oauth test suite to check nothing broke**

Run: `rtk pnpm vitest run server/api/oauth server/utils/mcp`
Expected: PASS — `register.test.ts` still passes since `verifiedOrigin` defaults to `null` and `McpOAuthClientRecord`'s new field doesn't break the memory store (it just spreads the input).

- [ ] **Step 6: Commit**

```bash
git add server/utils/mcp/oauth.ts server/utils/mcp/__tests__/oauth.test.ts
git commit -m "feat(mcp): extract validateAuthorizationRequest and issueAuthorizationCode, validate scope subset"
```

---

### Task 4: Consent store methods

**Files:**
- Modify: `server/utils/mcp/oauth.ts` (add `ConsentRecord` type and store interface methods)
- Modify: `server/utils/mcp/oauth-store.ts` (Postgres implementation)
- Modify: `server/utils/mcp/__tests__/oauth.test.ts` (or a new co-located test — see Step 1)

**Interfaces:**
- Consumes: `mcpOauthConsents`, `mcpOauthClients`, `mcpOauthRefreshTokens` from `#server/db/schema.postgres` (existing tables).
- Produces:
  - `type ConsentRecord = { id: number; clientId: string; userId: string; resource: string; scope: string; createdAt: Date; revokedAt: Date | null }`
  - `McpOAuthStore.findActiveConsent(clientId: string, userId: string, resource: string): Promise<ConsentRecord | null>`
  - `McpOAuthStore.createConsent(input: { clientId: string; userId: string; resource: string; scope: string }): Promise<ConsentRecord>` — revokes any existing active row for the same `(clientId, userId, resource)` first, then inserts a fresh row.
  - `McpOAuthStore.revokeConsentAndTokens(clientId: string, userId: string): Promise<void>` — revokes the active consent row(s) and every non-revoked refresh token for that client+user.
  - `McpOAuthStore.listActiveConsentsForUser(userId: string): Promise<Array<ConsentRecord & { clientName: string; verifiedOrigin: string | null }>>`

- [ ] **Step 1: Write the failing tests**

Add to `server/utils/mcp/__tests__/oauth.test.ts` (new `describe` block at the end of the file):

```ts
describe("consent store methods (memory store)", () => {
  it("returns null when no active consent exists", async () => {
    const store = createMemoryMcpOAuthStore();
    expect(await store.findActiveConsent("client_1", "user_1", resource)).toBeNull();
  });

  it("createConsent revokes any prior active row before inserting a fresh one", async () => {
    const store = createMemoryMcpOAuthStore();
    const first = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    const second = await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read offline_access",
    });

    expect(second.id).not.toBe(first.id);
    const active = await store.findActiveConsent("client_1", "user_1", resource);
    expect(active?.id).toBe(second.id);
    expect(active?.scope).toBe("rankheld:project:read offline_access");
  });

  it("revokeConsentAndTokens revokes the consent and every refresh token for that client+user", async () => {
    const store = createMemoryMcpOAuthStore();
    await store.createConsent({
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    await store.createRefreshToken({
      tokenHash: "hash_1",
      familyId: "family_1",
      clientId: "client_1",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
      expiresAt: new Date(Date.now() + 1000),
    });

    await store.revokeConsentAndTokens("client_1", "user_1");

    expect(await store.findActiveConsent("client_1", "user_1", resource)).toBeNull();
    const token = await store.findRefreshTokenByHash("hash_1");
    expect(token?.revokedAt).toBeTruthy();
  });

  it("listActiveConsentsForUser returns only that user's active grants with client display info", async () => {
    const store = createMemoryMcpOAuthStore();
    // Use store.createClient directly (not registerMcpClient) for full
    // control over the clientId used in the consent row below.
    await store.createClient({
      clientId: "client_known",
      clientSecretHash: null,
      clientName: "Claude",
      verifiedOrigin: "Claude",
      redirectUris: ["https://claude.ai/callback"],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scope: "rankheld:project:read",
      tokenEndpointAuthMethod: "none",
      createdByUserId: null,
    });
    await store.createConsent({
      clientId: "client_known",
      userId: "user_1",
      resource,
      scope: "rankheld:project:read",
    });
    await store.createConsent({
      clientId: "client_known",
      userId: "user_2",
      resource,
      scope: "rankheld:project:read",
    });

    const list = await store.listActiveConsentsForUser("user_1");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      clientId: "client_known",
      clientName: "Claude",
      verifiedOrigin: "Claude",
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/oauth.test.ts`
Expected: FAIL — the memory store has no consent methods yet.

- [ ] **Step 3: Add `ConsentRecord` and interface methods in `server/utils/mcp/oauth.ts`**

Add after `McpRefreshTokenRecord`:

```ts
export type ConsentRecord = {
  id: number;
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
  createdAt: Date;
  revokedAt: Date | null;
};

export type ConsentWithClientInfo = ConsentRecord & {
  clientName: string;
  verifiedOrigin: string | null;
};
```

Add methods to the `McpOAuthStore` type:

```ts
export type McpOAuthStore = {
  createClient(input: McpOAuthClientRecord): Promise<McpOAuthClientRecord>;
  findClient(clientId: string): Promise<McpOAuthClientRecord | null>;
  createAuthorizationCode(
    input: McpAuthorizationCodeRecord,
  ): Promise<McpAuthorizationCodeRecord>;
  findAuthorizationCodeByHash(
    codeHash: string,
  ): Promise<McpAuthorizationCodeRecord | null>;
  markAuthorizationCodeUsed(codeHash: string, usedAt: Date): Promise<void>;
  createRefreshToken(
    input: McpRefreshTokenRecord,
  ): Promise<McpRefreshTokenRecord>;
  findRefreshTokenByHash(
    tokenHash: string,
  ): Promise<McpRefreshTokenRecord | null>;
  rotateRefreshToken(tokenHash: string, rotatedAt: Date): Promise<void>;
  revokeRefreshTokenFamily(familyId: string, revokedAt: Date): Promise<void>;
  revokeRefreshToken(tokenHash: string, revokedAt: Date): Promise<void>;
  findActiveConsent(
    clientId: string,
    userId: string,
    resource: string,
  ): Promise<ConsentRecord | null>;
  createConsent(input: {
    clientId: string;
    userId: string;
    resource: string;
    scope: string;
  }): Promise<ConsentRecord>;
  revokeConsentAndTokens(clientId: string, userId: string): Promise<void>;
  listActiveConsentsForUser(userId: string): Promise<ConsentWithClientInfo[]>;
};
```

- [ ] **Step 4: Implement the memory store methods**

In `createMemoryMcpOAuthStore()`, add a `consents` map and a counter above the `return {`:

```ts
export function createMemoryMcpOAuthStore(): McpOAuthStore {
  const clients = new Map<string, McpOAuthClientRecord>();
  const codes = new Map<string, McpAuthorizationCodeRecord>();
  const refreshTokens = new Map<string, McpRefreshTokenRecord>();
  const consents = new Map<number, ConsentRecord>();
  let nextConsentId = 1;
```

Add methods inside the returned object, after `revokeRefreshToken`:

```ts
    async findActiveConsent(clientId, userId, resource) {
      for (const consent of consents.values()) {
        if (
          consent.clientId === clientId &&
          consent.userId === userId &&
          consent.resource === resource &&
          !consent.revokedAt
        ) {
          return { ...consent };
        }
      }
      return null;
    },
    async createConsent(input) {
      for (const consent of consents.values()) {
        if (
          consent.clientId === input.clientId &&
          consent.userId === input.userId &&
          consent.resource === input.resource &&
          !consent.revokedAt
        ) {
          consent.revokedAt = new Date();
        }
      }
      const record: ConsentRecord = {
        id: nextConsentId++,
        clientId: input.clientId,
        userId: input.userId,
        resource: input.resource,
        scope: input.scope,
        createdAt: new Date(),
        revokedAt: null,
      };
      consents.set(record.id, record);
      return { ...record };
    },
    async revokeConsentAndTokens(clientId, userId) {
      const revokedAt = new Date();
      for (const consent of consents.values()) {
        if (
          consent.clientId === clientId &&
          consent.userId === userId &&
          !consent.revokedAt
        ) {
          consent.revokedAt = revokedAt;
        }
      }
      for (const token of refreshTokens.values()) {
        if (
          token.clientId === clientId &&
          token.userId === userId &&
          !token.revokedAt
        ) {
          token.revokedAt = revokedAt;
        }
      }
    },
    async listActiveConsentsForUser(userId) {
      const result: ConsentWithClientInfo[] = [];
      for (const consent of consents.values()) {
        if (consent.userId !== userId || consent.revokedAt) continue;
        const client = clients.get(consent.clientId);
        result.push({
          ...consent,
          clientName: client?.clientName ?? "Unknown client",
          verifiedOrigin: client?.verifiedOrigin ?? null,
        });
      }
      return result;
    },
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `rtk pnpm vitest run server/utils/mcp/__tests__/oauth.test.ts`
Expected: PASS (9 tests total in the file)

- [ ] **Step 6: Implement the Postgres store methods in `server/utils/mcp/oauth-store.ts`**

Update the imports at the top of the file:

```ts
import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "#server/db";
import {
  mcpOauthAuthorizationCodes,
  mcpOauthClients,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
} from "#server/db/schema.postgres";

import type {
  ConsentRecord,
  ConsentWithClientInfo,
  McpAuthorizationCodeRecord,
  McpOAuthClientRecord,
  McpOAuthStore,
  McpRefreshTokenRecord,
} from "./oauth";
```

Update `toClientRecord` to carry `verifiedOrigin`:

```ts
function toClientRecord(
  row: typeof mcpOauthClients.$inferSelect,
): McpOAuthClientRecord {
  return {
    clientId: row.clientId,
    clientSecretHash: row.clientSecretHash,
    clientName: row.clientName,
    verifiedOrigin: row.verifiedOrigin,
    redirectUris: row.redirectUris,
    grantTypes: row.grantTypes,
    responseTypes: row.responseTypes,
    scope: row.scope,
    tokenEndpointAuthMethod: row.tokenEndpointAuthMethod,
    createdByUserId: row.createdByUserId,
    revokedAt: row.revokedAt,
  };
}
```

Add a `toConsentRecord` helper next to `toRefreshTokenRecord`:

```ts
function toConsentRecord(
  row: typeof mcpOauthConsents.$inferSelect,
): ConsentRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    userId: row.userId,
    resource: row.resource,
    scope: row.scope,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}
```

Update `createClient` to persist `verifiedOrigin`:

```ts
    async createClient(input) {
      const rows = await db
        .insert(mcpOauthClients)
        .values({
          clientId: input.clientId,
          clientSecretHash: input.clientSecretHash,
          clientName: input.clientName,
          verifiedOrigin: input.verifiedOrigin,
          redirectUris: input.redirectUris,
          grantTypes: input.grantTypes,
          responseTypes: input.responseTypes,
          scope: input.scope,
          tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
          createdByUserId: input.createdByUserId,
        })
        .returning();
      return toClientRecord(rows[0]!);
    },
```

Add the four new methods to the returned store object, after `revokeRefreshToken`:

```ts
    async findActiveConsent(clientId, userId, resource) {
      const rows = await db
        .select()
        .from(mcpOauthConsents)
        .where(
          and(
            eq(mcpOauthConsents.clientId, clientId),
            eq(mcpOauthConsents.userId, userId),
            eq(mcpOauthConsents.resource, resource),
            isNull(mcpOauthConsents.revokedAt),
          ),
        )
        .limit(1);
      const row = first(rows);
      return row ? toConsentRecord(row) : null;
    },
    async createConsent(input) {
      await db
        .update(mcpOauthConsents)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(mcpOauthConsents.clientId, input.clientId),
            eq(mcpOauthConsents.userId, input.userId),
            eq(mcpOauthConsents.resource, input.resource),
            isNull(mcpOauthConsents.revokedAt),
          ),
        );
      const rows = await db
        .insert(mcpOauthConsents)
        .values({
          clientId: input.clientId,
          userId: input.userId,
          resource: input.resource,
          scope: input.scope,
        })
        .returning();
      return toConsentRecord(rows[0]!);
    },
    async revokeConsentAndTokens(clientId, userId) {
      const revokedAt = new Date();
      await db
        .update(mcpOauthConsents)
        .set({ revokedAt })
        .where(
          and(
            eq(mcpOauthConsents.clientId, clientId),
            eq(mcpOauthConsents.userId, userId),
            isNull(mcpOauthConsents.revokedAt),
          ),
        );
      await db
        .update(mcpOauthRefreshTokens)
        .set({ revokedAt })
        .where(
          and(
            eq(mcpOauthRefreshTokens.clientId, clientId),
            eq(mcpOauthRefreshTokens.userId, userId),
            isNull(mcpOauthRefreshTokens.revokedAt),
          ),
        );
    },
    async listActiveConsentsForUser(userId) {
      const rows = await db
        .select({
          id: mcpOauthConsents.id,
          clientId: mcpOauthConsents.clientId,
          userId: mcpOauthConsents.userId,
          resource: mcpOauthConsents.resource,
          scope: mcpOauthConsents.scope,
          createdAt: mcpOauthConsents.createdAt,
          revokedAt: mcpOauthConsents.revokedAt,
          clientName: mcpOauthClients.clientName,
          verifiedOrigin: mcpOauthClients.verifiedOrigin,
        })
        .from(mcpOauthConsents)
        .innerJoin(
          mcpOauthClients,
          eq(mcpOauthClients.clientId, mcpOauthConsents.clientId),
        )
        .where(
          and(
            eq(mcpOauthConsents.userId, userId),
            isNull(mcpOauthConsents.revokedAt),
          ),
        )
        .orderBy(desc(mcpOauthConsents.createdAt));
      return rows as ConsentWithClientInfo[];
    },
```

- [ ] **Step 7: Type-check**

Run: `rtk pnpm exec vue-tsc --noEmit` (or the project's existing typecheck script)
Expected: no new type errors.

- [ ] **Step 8: Commit**

```bash
git add server/utils/mcp/oauth.ts server/utils/mcp/oauth-store.ts server/utils/mcp/__tests__/oauth.test.ts
git commit -m "feat(mcp): add consent store methods (find, create, revoke, list)"
```

---

### Task 5: Capture verified origin at client registration

**Files:**
- Modify: `server/api/oauth/register.post.ts`
- Modify: `server/api/oauth/__tests__/register.test.ts`

**Interfaces:**
- Consumes: `matchKnownOrigin` (Task 2), `registerMcpClient(body, store, verifiedOrigin?)` (Task 3).

- [ ] **Step 1: Write the failing test**

Add to `server/api/oauth/__tests__/register.test.ts` (this file tests `registerMcpClient` directly, not the HTTP handler — add a test proving the plumbing, matching the existing style in that file):

```ts
it("stores a verified origin when passed through", async () => {
  const store = createMemoryMcpOAuthStore();

  const client = await registerMcpClient(
    {
      client_name: "Claude",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      scope: "rankheld:project:read",
    },
    store,
    "Claude",
  );

  const stored = await store.findClient(client.client_id);
  expect(stored?.verifiedOrigin).toBe("Claude");
});

it("defaults verified origin to null when not passed", async () => {
  const store = createMemoryMcpOAuthStore();

  const client = await registerMcpClient(
    {
      client_name: "Unknown Client",
      redirect_uris: ["http://localhost:5555/callback"],
    },
    store,
  );

  const stored = await store.findClient(client.client_id);
  expect(stored?.verifiedOrigin).toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run server/api/oauth/__tests__/register.test.ts`
Expected: FAIL — Task 3 already added the parameter, so check first; if Task 3 was completed correctly this may already pass. If so, skip to Step 5 (commit only the register.post.ts change from Step 3).

- [ ] **Step 3: Wire up `register.post.ts`**

```ts
import { matchKnownOrigin } from "#server/utils/mcp/known-clients";
import { toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { registerMcpClient } from "#server/utils/mcp/oauth";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);
    const verifiedOrigin = matchKnownOrigin(
      getHeader(event, "origin") ?? getHeader(event, "referer"),
    );
    const registration = await registerMcpClient(
      body,
      createPostgresMcpOAuthStore(),
      verifiedOrigin,
    );
    setResponseStatus(event, 201);
    return registration;
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `rtk pnpm vitest run server/api/oauth/__tests__/register.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/api/oauth/register.post.ts server/api/oauth/__tests__/register.test.ts
git commit -m "feat(mcp): capture verified client origin at registration"
```

---

### Task 6: Rewire `authorize.get.ts` to check consent

**Files:**
- Modify: `server/api/oauth/authorize.get.ts`

**Interfaces:**
- Consumes: `validateAuthorizationRequest`, `issueAuthorizationCode` (Task 3), `store.findActiveConsent` (Task 4), `toOAuthErrorResponse` (existing).

- [ ] **Step 1: Replace the handler**

```ts
import { auth } from "#server/utils/auth";
import { toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import {
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

function queryString(query: Record<string, unknown>, key: string) {
  const value = query[key];
  if (Array.isArray(value))
    return typeof value[0] === "string" ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    // login.vue reads `redirect` (not `returnTo`) and only accepts relative,
    // same-origin paths — match the app-wide convention from
    // app/middleware/auth.ts so the post-login bounce lands back here with
    // the original OAuth query string intact instead of falling through to
    // the "/dashboard" default.
    const loginUrl = new URL("/login", getRequestURL(event));
    loginUrl.searchParams.set("redirect", event.path);
    return sendRedirect(event, loginUrl.toString());
  }

  const query = getQuery(event);
  const store = createPostgresMcpOAuthStore();
  const tokenOptions = getMcpTokenIssuerOptions(useRuntimeConfig());

  try {
    const validated = await validateAuthorizationRequest(
      {
        responseType: queryString(query, "response_type"),
        clientId: queryString(query, "client_id"),
        redirectUri: queryString(query, "redirect_uri"),
        codeChallenge: queryString(query, "code_challenge"),
        codeChallengeMethod: queryString(query, "code_challenge_method"),
        state: queryString(query, "state"),
        scope: queryString(query, "scope"),
        resource: queryString(query, "resource"),
        prompt: queryString(query, "prompt"),
      },
      store,
      tokenOptions,
    );

    const activeConsent = await store.findActiveConsent(
      validated.clientId,
      session.user.id,
      validated.resource,
    );

    if (validated.forceConsent || !activeConsent) {
      const consentUrl = new URL(getRequestURL(event));
      consentUrl.pathname = "/oauth-consent";
      consentUrl.searchParams.set("client_name", validated.client.clientName);
      consentUrl.searchParams.set(
        "verified_origin",
        validated.client.verifiedOrigin ?? "",
      );
      return sendRedirect(event, consentUrl.toString());
    }

    const code = await issueAuthorizationCode(
      {
        userId: session.user.id,
        clientId: validated.clientId,
        redirectUri: validated.redirectUri,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod,
        resource: validated.resource,
        scope: validated.scope,
        consentId: activeConsent.id,
      },
      store,
    );

    const redirect = new URL(validated.redirectUri);
    redirect.searchParams.set("code", code);
    if (validated.state) redirect.searchParams.set("state", validated.state);
    return sendRedirect(event, redirect.toString());
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
```

Note: `getRequestURL(event)` already includes the original query string, so `consentUrl` carries every original param (`response_type`, `client_id`, `redirect_uri`, `code_challenge`, `code_challenge_method`, `state`, `scope`, `resource`, `prompt`) through to `/oauth-consent` automatically — only `client_name`/`verified_origin` need to be appended.

- [ ] **Step 2: Run the existing test suite touching this file**

Run: `rtk pnpm vitest run server/api/oauth server/utils/mcp`
Expected: PASS — no test file directly exercises `authorize.get.ts` yet (confirmed during investigation — this repo doesn't unit-test route handlers directly), so this step just guards against breaking `oauth.ts`/`oauth-store.ts` consumers.

- [ ] **Step 3: Commit**

```bash
git add server/api/oauth/authorize.get.ts
git commit -m "feat(mcp): check consent before issuing authorization codes"
```

---

### Task 7: `POST /api/oauth/consent`

**Files:**
- Create: `server/api/oauth/consent.post.ts`
- Create: `server/api/oauth/__tests__/consent.test.ts`

**Interfaces:**
- Consumes: `validateAuthorizationRequest`, `issueAuthorizationCode` (Task 3), `store.createConsent` (Task 4), `oauthError`/`toOAuthErrorResponse` (existing), `auth.api.getSession` (existing, `#server/utils/auth`).

This task's core logic (`validateAuthorizationRequest` + `issueAuthorizationCode` + `store.createConsent`) is exercised indirectly through Task 3/4's tests. The handler itself wires session + Origin checks around that logic; since this repo doesn't unit-test route handlers directly (confirmed during the `authorize.get.ts` bug investigation earlier), this task's test targets the two things that are *not* already covered: the Origin check and the approve/deny branching, by testing them as extracted logic rather than through raw HTTP.

- [ ] **Step 1: Write the failing test for the origin-check helper**

Create `server/api/oauth/__tests__/consent.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { originIsTrusted } from "#server/api/oauth/consent.post";

describe("originIsTrusted", () => {
  it("accepts a matching origin", () => {
    expect(
      originIsTrusted("https://aio.rankheld.de", "https://aio.rankheld.de"),
    ).toBe(true);
  });

  it("accepts a matching referer with a path", () => {
    expect(
      originIsTrusted(
        "https://aio.rankheld.de/oauth-consent?x=1",
        "https://aio.rankheld.de",
      ),
    ).toBe(true);
  });

  it("rejects a mismatched origin", () => {
    expect(originIsTrusted("https://evil.com", "https://aio.rankheld.de")).toBe(
      false,
    );
  });

  it("rejects a missing origin", () => {
    expect(originIsTrusted(undefined, "https://aio.rankheld.de")).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run server/api/oauth/__tests__/consent.test.ts`
Expected: FAIL — `consent.post.ts` doesn't exist.

- [ ] **Step 3: Implement `server/api/oauth/consent.post.ts`**

```ts
import { auth } from "#server/utils/auth";
import {
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "#server/utils/mcp/oauth";
import { oauthError, toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

function stringField(body: Record<string, unknown>, key: string) {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

// Exported for unit testing — see server/api/oauth/__tests__/consent.test.ts.
// Modern browsers send `Origin` on every POST (same-site or cross-site), so
// this rejects a forged cross-site form submission even though the session
// cookie's default SameSite=Lax already blocks the cookie in most cases —
// defense in depth on top of that, not instead of it.
export function originIsTrusted(
  originOrReferer: string | undefined,
  expectedOrigin: string,
): boolean {
  if (!originOrReferer) return false;
  try {
    return new URL(originOrReferer).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

export default defineEventHandler(async (event) => {
  try {
    const config = useRuntimeConfig();
    const expectedOrigin =
      config.public.betterAuthUrl || process.env.BETTER_AUTH_URL;
    if (
      !expectedOrigin ||
      !originIsTrusted(
        getHeader(event, "origin") ?? getHeader(event, "referer"),
        expectedOrigin,
      )
    ) {
      throw oauthError(400, "invalid_request", "Untrusted request origin");
    }

    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) {
      throw oauthError(401, "invalid_request", "Authentication required");
    }

    const body = ((await readBody(event)) ?? {}) as Record<string, unknown>;
    const store = createPostgresMcpOAuthStore();
    const tokenOptions = getMcpTokenIssuerOptions(config);

    const validated = await validateAuthorizationRequest(
      {
        responseType: stringField(body, "response_type"),
        clientId: stringField(body, "client_id"),
        redirectUri: stringField(body, "redirect_uri"),
        codeChallenge: stringField(body, "code_challenge"),
        codeChallengeMethod: stringField(body, "code_challenge_method"),
        state: stringField(body, "state"),
        scope: stringField(body, "scope"),
        resource: stringField(body, "resource"),
        prompt: stringField(body, "prompt"),
      },
      store,
      tokenOptions,
    );

    const redirect = new URL(validated.redirectUri);
    const decision = stringField(body, "decision");

    if (decision !== "approve") {
      redirect.searchParams.set("error", "access_denied");
      if (validated.state) redirect.searchParams.set("state", validated.state);
      return sendRedirect(event, redirect.toString());
    }

    const consent = await store.createConsent({
      clientId: validated.clientId,
      userId: session.user.id,
      resource: validated.resource,
      scope: validated.scope,
    });

    const code = await issueAuthorizationCode(
      {
        userId: session.user.id,
        clientId: validated.clientId,
        redirectUri: validated.redirectUri,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod,
        resource: validated.resource,
        scope: validated.scope,
        consentId: consent.id,
      },
      store,
    );

    redirect.searchParams.set("code", code);
    if (validated.state) redirect.searchParams.set("state", validated.state);
    return sendRedirect(event, redirect.toString());
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `rtk pnpm vitest run server/api/oauth/__tests__/consent.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add server/api/oauth/consent.post.ts server/api/oauth/__tests__/consent.test.ts
git commit -m "feat(mcp): add POST /api/oauth/consent approve/deny endpoint"
```

---

### Task 8: Account-facing consent list and revoke endpoints

**Files:**
- Create: `server/api/account/mcp/consents/index.get.ts`
- Create: `server/api/account/mcp/consents/[id].delete.ts`
- Create: `server/api/account/mcp/__tests__/consents.test.ts`

**Interfaces:**
- Consumes: `store.listActiveConsentsForUser`, `store.revokeConsentAndTokens` (Task 4).
- Produces: `GET /api/account/mcp/consents` → `{ consents: Array<{ id, clientId, clientName, verifiedOrigin, scope, createdAt }> }`; `DELETE /api/account/mcp/consents/:id` → `{ ok: true }` or 404.

This task's DB-dependent logic is already covered by Task 4's memory-store tests (`listActiveConsentsForUser`, `revokeConsentAndTokens`). The handler-specific test covers only the ownership check in the delete route (a plain function, extracted so it's testable without a live Postgres instance).

- [ ] **Step 1: Write the failing test for the ownership check**

Create `server/api/account/mcp/__tests__/consents.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { consentBelongsToUser } from "#server/api/account/mcp/consents/[id].delete";

describe("consentBelongsToUser", () => {
  it("returns true when the consent's userId matches the session user", () => {
    expect(
      consentBelongsToUser({ userId: "user_1" }, "user_1"),
    ).toBe(true);
  });

  it("returns false when the consent belongs to another user", () => {
    expect(
      consentBelongsToUser({ userId: "user_2" }, "user_1"),
    ).toBe(false);
  });

  it("returns false when no consent row was found", () => {
    expect(consentBelongsToUser(null, "user_1")).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run server/api/account/mcp/__tests__/consents.test.ts`
Expected: FAIL — the files don't exist yet.

- [ ] **Step 3: Implement `server/api/account/mcp/consents/index.get.ts`**

```ts
import { auth } from "#server/utils/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const consents = await createPostgresMcpOAuthStore().listActiveConsentsForUser(
    session.user.id,
  );

  return {
    consents: consents.map((consent) => ({
      id: consent.id,
      clientId: consent.clientId,
      clientName: consent.clientName,
      verifiedOrigin: consent.verifiedOrigin,
      scope: consent.scope,
      createdAt: consent.createdAt,
    })),
  };
});
```

- [ ] **Step 4: Implement `server/api/account/mcp/consents/[id].delete.ts`**

```ts
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { mcpOauthConsents } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

// Exported for unit testing — see server/api/account/mcp/__tests__/consents.test.ts.
export function consentBelongsToUser(
  consent: { userId: string } | null,
  sessionUserId: string,
): boolean {
  return consent?.userId === sessionUserId;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, message: "Invalid consent id" });
  }

  const rows = await db
    .select({
      clientId: mcpOauthConsents.clientId,
      userId: mcpOauthConsents.userId,
    })
    .from(mcpOauthConsents)
    .where(eq(mcpOauthConsents.id, id))
    .limit(1);
  const consent = rows[0] ?? null;

  if (!consentBelongsToUser(consent, session.user.id)) {
    throw createError({ statusCode: 404 });
  }

  await createPostgresMcpOAuthStore().revokeConsentAndTokens(
    consent!.clientId,
    session.user.id,
  );

  return { ok: true };
});
```

- [ ] **Step 5: Run test to verify it passes**

Run: `rtk pnpm vitest run server/api/account/mcp/__tests__/consents.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add server/api/account/mcp/consents/index.get.ts server/api/account/mcp/consents/\[id\].delete.ts server/api/account/mcp/__tests__/consents.test.ts
git commit -m "feat(mcp): add account-facing consent list and revoke endpoints"
```

---

### Task 9: `oauth-consent.vue` page

**Files:**
- Create: `app/pages/oauth-consent.vue`
- Create: `app/pages/oauth-consent.test.ts`

**Interfaces:**
- Consumes: query params from `authorize.get.ts`'s redirect (Task 6): `response_type`, `client_id`, `redirect_uri`, `code_challenge`, `code_challenge_method`, `state`, `scope`, `resource`, `prompt`, `client_name`, `verified_origin`.
- Produces: a plain HTML form POST to `/api/oauth/consent` (Task 7) — no `fetch`/`$fetch`, so the browser handles the resulting cross-origin redirect to the MCP client's own callback URL natively, avoiding CORS on a redirect-following `fetch`.

- [ ] **Step 1: Write the failing page-source test**

This repo's existing pattern for page-level tests is source assertions (see `account-settings.test.ts`, `project-settings-delete.test.ts`) rather than component-mount tests. Create `app/pages/oauth-consent.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("oauth-consent page", () => {
  it("requires an authenticated session", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('middleware: "auth"');
  });

  it("submits a plain form POST to /api/oauth/consent, not fetch", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('action="/api/oauth/consent"');
    expect(page).toContain('method="post"');
    expect(page).not.toContain("$fetch(\"/api/oauth/consent\"");
    expect(page).not.toContain("$fetch('/api/oauth/consent'");
  });

  it("carries every original authorize param as a hidden field", () => {
    const page = read("app/pages/oauth-consent.vue");
    for (const field of [
      "response_type",
      "client_id",
      "redirect_uri",
      "code_challenge",
      "code_challenge_method",
      "state",
      "scope",
      "resource",
      "prompt",
    ]) {
      expect(page).toContain(field);
    }
  });

  it("has separate approve and deny submit buttons sharing the decision field", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('name="decision"');
    expect(page).toContain('value="approve"');
    expect(page).toContain('value="deny"');
  });

  it("shows a verified badge or an explicit unverified warning, never trusting client_name alone for trust styling", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("verifiedOrigin");
    expect(page).toContain("Unverified");
  });

  it("renders human-readable scope labels, not raw scope strings, for every known scope", () => {
    const page = read("app/pages/oauth-consent.vue");
    for (const scope of [
      "rankheld:project:read",
      "rankheld:analysis:read",
      "rankheld:annotation:write",
      "rankheld:context:write",
      "rankheld:keyword:write",
      "offline_access",
    ]) {
      expect(page).toContain(scope);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run app/pages/oauth-consent.test.ts`
Expected: FAIL — the page doesn't exist.

- [ ] **Step 3: Implement `app/pages/oauth-consent.vue`**

```vue
<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Authorize access",
});

const route = useRoute();

function queryString(key: string) {
  const value = route.query[key];
  return typeof value === "string" ? value : "";
}

const clientName = computed(
  () => queryString("client_name") || "Unknown application",
);
const verifiedOrigin = computed(() => queryString("verified_origin"));
const requestedScopes = computed(() =>
  queryString("scope").split(/\s+/).filter(Boolean),
);

const SCOPE_LABELS: Record<string, string> = {
  "rankheld:project:read": "Read your projects and SEO data",
  "rankheld:analysis:read": "Read Core Web Vitals and performance analysis",
  "rankheld:annotation:write": "Create and edit performance annotations",
  "rankheld:context:write": "Create and edit project agent context",
  "rankheld:keyword:write": "Create and edit keyword targets",
  "offline_access": "Stay connected between sessions",
};

function scopeLabel(scope: string) {
  return SCOPE_LABELS[scope] ?? scope;
}

const HIDDEN_FIELDS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
  "prompt",
] as const;
</script>

<template>
  <div class="mx-auto max-w-md py-12">
    <Card>
      <CardHeader>
        <CardTitle>Authorize access</CardTitle>
        <CardDescription>
          <span v-if="verifiedOrigin" class="text-foreground">
            Verified: {{ verifiedOrigin }}
          </span>
          <span v-else class="text-destructive">
            Unverified third-party application
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <strong class="text-foreground">{{ clientName }}</strong>
          wants to access your Rankheld account.
        </p>
        <div>
          <p
            class="mb-2 text-xs font-semibold uppercase text-muted-foreground"
          >
            This will allow it to:
          </p>
          <ul class="space-y-1 text-sm text-foreground">
            <li v-for="scope in requestedScopes" :key="scope">
              {{ scopeLabel(scope) }}
            </li>
          </ul>
        </div>
      </CardContent>
      <CardFooter>
        <form
          method="post"
          action="/api/oauth/consent"
          class="flex w-full justify-end gap-2"
        >
          <input
            v-for="field in HIDDEN_FIELDS"
            :key="field"
            type="hidden"
            :name="field"
            :value="queryString(field)"
          />
          <Button type="submit" name="decision" value="deny" variant="outline">
            Deny
          </Button>
          <Button type="submit" name="decision" value="approve">
            Allow
          </Button>
        </form>
      </CardFooter>
    </Card>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `rtk pnpm vitest run app/pages/oauth-consent.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add app/pages/oauth-consent.vue app/pages/oauth-consent.test.ts
git commit -m "feat(mcp): add OAuth consent screen page"
```

---

### Task 10: Wire up "Connected clients" in account settings

**Files:**
- Modify: `app/pages/account/mcp/index.vue`
- Modify: `app/pages/account-settings.test.ts`

**Interfaces:**
- Consumes: `GET /api/account/mcp/consents`, `DELETE /api/account/mcp/consents/:id` (Task 8).

- [ ] **Step 1: Write the failing test**

Add to `app/pages/account-settings.test.ts`, inside the existing `describe` block:

```ts
it("wires the connected clients card to the consent API with a revoke action", () => {
  const access = read("app/pages/account/mcp/index.vue");

  expect(access).toContain("/api/account/mcp/consents");
  expect(access).toContain("revokeConsent");
  expect(access).not.toContain(
    "Active MCP client listing and per-client revocation will appear here",
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `rtk pnpm vitest run app/pages/account-settings.test.ts -t "connected clients"`
Expected: FAIL — the placeholder card is still static.

- [ ] **Step 3: Update `app/pages/account/mcp/index.vue`**

Add to the `<script setup>` block, after the existing `copyValue` function:

```ts
type ConnectedClient = {
  id: number;
  clientId: string;
  clientName: string;
  verifiedOrigin: string | null;
  scope: string;
  createdAt: string;
};

const { data: consentsData, refresh: refreshConsents } = await useFetch<{
  consents: ConnectedClient[];
}>("/api/account/mcp/consents");

const revokingId = ref<number | null>(null);

const revokeConsent = async (id: number) => {
  revokingId.value = id;
  try {
    await $fetch(`/api/account/mcp/consents/${id}`, { method: "DELETE" });
    await refreshConsents();
    $toast.success("Access revoked");
  } catch {
    $toast.error("Failed to revoke access");
  } finally {
    revokingId.value = null;
  }
};
```

Replace the placeholder "Connected clients" `<Card>` (the last one in the template) with:

```vue
      <Card>
        <CardHeader>
          <CardTitle>Connected clients</CardTitle>
          <CardDescription>
            Apps you've granted access to your Rankheld account.
          </CardDescription>
        </CardHeader>
        <CardContent
          v-if="!consentsData?.consents.length"
          class="text-sm text-muted-foreground"
        >
          No connected clients yet.
        </CardContent>
        <CardContent v-else class="space-y-3">
          <div
            v-for="consent in consentsData.consents"
            :key="consent.id"
            class="flex items-center justify-between gap-3 rounded-md border border-border p-3"
          >
            <div class="min-w-0">
              <p class="text-sm font-medium text-foreground">
                {{ consent.clientName }}
              </p>
              <p class="text-xs text-muted-foreground">
                <span v-if="consent.verifiedOrigin">
                  Verified: {{ consent.verifiedOrigin }}
                </span>
                <span v-else>Unverified third-party application</span>
              </p>
            </div>
            <Button
              variant="outline"
              :loading="revokingId === consent.id"
              @click="revokeConsent(consent.id)"
            >
              Revoke
            </Button>
          </div>
        </CardContent>
      </Card>
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `rtk pnpm vitest run app/pages/account-settings.test.ts`
Expected: PASS (all tests in the file, including the pre-existing ones — confirm none regressed)

- [ ] **Step 5: Commit**

```bash
git add app/pages/account/mcp/index.vue app/pages/account-settings.test.ts
git commit -m "feat(mcp): list and revoke connected MCP clients in account settings"
```

---

### Task 11: Manual end-to-end verification

**Files:** none (verification only — no code changes)

This is the gate called out in the spec's Testing section: the two real bugs found during investigation (the `returnTo`/`redirect` mismatch, and the missing consent step itself) were both invisible to this repo's existing test suite because it only unit-tests extracted helpers, never the actual route/redirect chain. Do not skip this task.

- [ ] **Step 1: Start the dev server**

Run: `npm run dev` (background) and wait for it to report ready on `http://127.0.0.1:9999`.

- [ ] **Step 2: Register a test client**

```bash
curl -s -X POST http://127.0.0.1:9999/api/oauth/register \
  -H 'content-type: application/json' \
  -d '{"client_name":"Manual Test Client","redirect_uris":["http://localhost:5555/callback"],"scope":"rankheld:project:read offline_access"}'
```

Expected: `201` with a `client_id` starting `mcp_`. Note the `client_id` for the next step.

- [ ] **Step 3: Hit `/api/oauth/authorize` unauthenticated**

```bash
curl -s -o /dev/null -D - "http://127.0.0.1:9999/api/oauth/authorize?response_type=code&client_id=<client_id>&redirect_uri=http://localhost:5555/callback&code_challenge=abc&code_challenge_method=S256&state=xyz"
```

Expected: `302` with `Location: http://127.0.0.1:9999/login?redirect=%2Fapi%2Foauth%2Fauthorize%3F...` — full original query string preserved, relative path.

- [ ] **Step 4: Log in via a real browser and repeat the authorize request**

In a browser, log in to `http://127.0.0.1:9999`, copy the session cookie (browser devtools → Application → Cookies), then:

```bash
curl -s -o /dev/null -D - "http://127.0.0.1:9999/api/oauth/authorize?response_type=code&client_id=<client_id>&redirect_uri=http://localhost:5555/callback&code_challenge=abc&code_challenge_method=S256&state=xyz" \
  -H "Cookie: <paste session cookie here>"
```

Expected: `302` with `Location: http://127.0.0.1:9999/oauth-consent?response_type=code&client_id=...&client_name=Manual+Test+Client&verified_origin=`.

- [ ] **Step 5: Approve via the consent endpoint**

```bash
curl -s -o /dev/null -D - -X POST http://127.0.0.1:9999/api/oauth/consent \
  -H "Cookie: <paste session cookie here>" \
  -H "Origin: http://127.0.0.1:9999" \
  --data-urlencode "response_type=code" \
  --data-urlencode "client_id=<client_id>" \
  --data-urlencode "redirect_uri=http://localhost:5555/callback" \
  --data-urlencode "code_challenge=abc" \
  --data-urlencode "code_challenge_method=S256" \
  --data-urlencode "state=xyz" \
  --data-urlencode "decision=approve"
```

Expected: `302` with `Location: http://localhost:5555/callback?code=...&state=xyz`.

- [ ] **Step 6: Repeat the authorize request from Step 4 (no `prompt=consent`) and confirm the fast path**

Run the same curl command as Step 4 again.

Expected: `302` directly to `http://localhost:5555/callback?code=...&state=xyz` — no `/oauth-consent` redirect, since an active consent now exists.

- [ ] **Step 7: Confirm the Origin check rejects a forged request**

```bash
curl -s -o /dev/null -D - -X POST http://127.0.0.1:9999/api/oauth/consent \
  -H "Cookie: <paste session cookie here>" \
  -H "Origin: https://evil.com" \
  --data-urlencode "response_type=code" \
  --data-urlencode "client_id=<client_id>" \
  --data-urlencode "redirect_uri=http://localhost:5555/callback" \
  --data-urlencode "code_challenge=abc" \
  --data-urlencode "code_challenge_method=S256" \
  --data-urlencode "decision=approve"
```

Expected: `400` with `{"error":"invalid_request", ...}`.

- [ ] **Step 8: Stop the dev server**

```bash
pkill -f "nuxt dev" 2>/dev/null; lsof -ti:9999 | xargs -r kill 2>/dev/null
```

- [ ] **Step 9: Record the result**

If every expected result in Steps 3–7 matched, the feature is verified end-to-end. If any step didn't match, return to the relevant task above — do not proceed to considering this plan complete.
