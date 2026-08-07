# MCP OAuth Consent Screen Design

## Goal

`authorize.get.ts` currently issues an authorization code for any authenticated session with zero user-facing confirmation — a client can register itself via public DCR and silently obtain access the moment the user happens to have a Rankheld session cookie. Add an explicit consent step, close the gaps that would otherwise undermine it (spoofable client identity, unvalidated scopes, no way to revoke), and fix the pre-existing bug that broke the login redirect for logged-out users.

## Scope

- Fix `authorize.get.ts`'s logged-out redirect: it sets `returnTo` with an absolute URL; `login.vue` only reads `redirect` and only accepts relative paths. Rename to match the app-wide convention (`app/middleware/auth.ts`).
- Add a consent screen (`app/pages/oauth-consent.vue`) shown before an authorization code is issued, unless the user already has an active, unforced consent for that `(client_id, resource)`.
- Add scope validation at authorize time: requested `scope` must be a subset of the client's registered `client.scope` (already sanitized against `MCP_SCOPES` at DCR time). Reject otherwise with `invalid_scope`.
- Add origin-verified trust badges for known clients (Claude, Codex, etc.) captured at DCR registration time from `Origin`/`Referer`, displayed on the consent screen instead of trusting the self-reported `client_name`.
- Wire the existing "Connected clients" placeholder card in `app/pages/account/mcp/index.vue` to a real list with per-client revoke, closing the loop the schema (`mcp_oauth_consents.revoked_at`) already anticipated.
- Add CSRF defense-in-depth (`Origin` check) on the new consent-decision endpoint.

Out of scope:

- No per-client scope _profiles_ (e.g. "Claude may only ever request X") — the subset-of-registered-scope check is sufficient and doesn't need a second registry.
- No changes to the token endpoint, refresh flow, or JWT signing.
- No retroactive consent backfill for already-connected clients — they get prompted once on next authorize (acceptable since real-world traffic observed from Claude always sends `prompt=consent` anyway).
- No email/audit notification on new consent grants.

## User Experience

**Consent screen.** Reached only after the existing session check in `authorize.get.ts` passes (logged-out users still go through `/login` first, unchanged apart from the param-name fix). Shows:

- The verified origin badge ("Verified: claude.ai") when the client's DCR registration matched a known origin, or an explicit "Unverified third-party application" notice when it didn't.
- The client's self-reported name, visually secondary to the origin badge.
- The requested scopes as human-readable labels (e.g. "Read your projects and SEO data"), sourced from a fixed map — scopes that fail validation never reach this screen because they're rejected earlier.
- Allow / Deny buttons. Allow creates the authorization code and redirects to the client's `redirect_uri` exactly like today's silent path. Deny redirects to `redirect_uri?error=access_denied&state=...` (RFC 6749 §4.1.2.1), no DB write.

**Reconnect behavior.** If the user already granted this exact client+resource and the request doesn't carry `prompt=consent`, the screen is skipped and the code is issued immediately — same latency as today. If the client sends `prompt=consent` (Claude does, per observed traffic) or no prior consent exists, the screen always shows.

**Connected clients (account settings).** `app/pages/account/mcp/index.vue`'s existing placeholder card becomes a real list: client name + verified-origin badge + granted scopes + granted date, each with a Revoke button. Revoking sets `revoked_at` on the consent row and revokes every refresh token issued to that `(client_id, user_id)` pair — the next tool call fails auth and the next reconnect shows the consent screen again.

## Backend Behavior

**Migration `0023_mcp_oauth_consent_flow.sql`** (hand-written, plus a matching `_journal.json` entry — `db:generate` is broken in this repo):

- `ALTER TABLE mcp_oauth_clients ADD COLUMN verified_origin text;`

**`server/utils/mcp/known-clients.ts`** (new): a static `Record<string, string>` mapping known client origins (`https://claude.ai`, `https://chatgpt.com`, `https://platform.openai.com`, ...) to a display name. Exports `matchKnownOrigin(originOrReferer: string | undefined): string | null`.

**`server/api/oauth/register.post.ts`**: reads `Origin`/`Referer` from the request, calls `matchKnownOrigin`, passes the result through to `registerMcpClient` to store as `verifiedOrigin`.

**`server/utils/mcp/oauth.ts`**:

- Extract `validateAuthorizationRequest(query, store, tokenOptions)`: the existing param/client/redirect-URI/resource checks from `authorize.get.ts`, plus the new scope-subset check (`requested scope ⊆ client.scope`, 400 `invalid_scope` otherwise). Returns `{ client, redirectUri, resource, scope, codeChallenge, codeChallengeMethod, state }` or throws an `oauthError`.
- Extract `issueAuthorizationCode(input, store)`: the code-creation + `store.createAuthorizationCode` call, taking a `consentId`. Used by both the fast path and the post-consent path so there's exactly one place codes are minted.

**`server/utils/mcp/oauth-store.ts`** + `McpOAuthStore` type — add:

- `findActiveConsent(clientId, userId, resource)`
- `createConsent({clientId, userId, resource, scope})` — always inserts a fresh row; callers revoke the prior active row first (audit trail via `revoked_at`, never mutate scope in place)
- `revokeConsentAndTokens(clientId, userId)` — sets `revoked_at` on the active consent row and on every non-revoked refresh token for that client+user pair
- `listActiveConsentsForUser(userId)` — for the account settings list, joined with client name/verified origin

**`server/api/oauth/authorize.get.ts`**: after the session check, call `validateAuthorizationRequest`, then `findActiveConsent`. If `prompt=consent` is present or no active consent exists, redirect to `/oauth-consent` with the full original query string plus `client_name` and `verified_origin` appended (both already loaded, no extra DB round trip on the consent page). Otherwise call `issueAuthorizationCode` directly (today's behavior, preserved for the remembered-consent path) and redirect immediately. Also fixes the `returnTo` → `redirect` / relative-path bug in the logged-out branch.

**`server/api/oauth/consent.post.ts`** (new): re-runs `validateAuthorizationRequest` against the posted fields (never trusts client-supplied validation from the page), requires a session (re-check, consent page is only reachable post-login but this endpoint must not assume that held true). On `decision=approve`: revokes any prior active consent for this `(client, user, resource)`, calls `createConsent`, then `issueAuthorizationCode`, redirects to `redirect_uri?code&state`. On `decision=deny`: redirects to `redirect_uri?error=access_denied&state`, no writes. Checks `Origin`/`Referer` against `betterAuthUrl`/`trustedOrigins` before doing anything, as CSRF defense-in-depth on top of the session cookie's default `SameSite=Lax`.

**`server/api/account/mcp/consents/index.get.ts`** (new): returns `listActiveConsentsForUser(session.user.id)` for the account settings page.

**`server/api/account/mcp/consents/[id].delete.ts`** (new): requires session, loads the consent row, 404s if it doesn't belong to the session user, else calls `revokeConsentAndTokens`.

## Frontend

**`app/pages/oauth-consent.vue`** (new, not under the `account/` settings shell — it's part of the auth handshake, minimal layout like `/login`). Reads the authorize query params from its own URL, renders the client identity block, a small local `scope → label` map (`app/utils/mcp-scope-labels.ts`) for the requested scopes, and Allow/Deny buttons that POST to `/api/oauth/consent` with all original fields plus `decision`.

**`app/pages/account/mcp/index.vue`**: replace the static "Connected clients" card body with a fetched list (`useFetch('/api/account/mcp/consents')`) and a Revoke button per row (confirmation dialog, matching the pattern in the project-delete settings page — destructive action, are-you-sure).

## Testing

TDD, extending the existing patterns in `server/api/oauth/__tests__/`:

- `oauth.test.ts`: `validateAuthorizationRequest` rejects scopes outside `client.scope`; `issueAuthorizationCode` is the single code-minting path.
- `oauth-store` memory-store tests: `findActiveConsent`/`createConsent` revoke-then-insert semantics; `revokeConsentAndTokens` revokes both the consent row and every refresh token for that client+user.
- `consent.test.ts`: approve path creates a consent row and redirects with `code`; deny path redirects with `error=access_denied` and writes nothing; missing/mismatched `Origin` header is rejected.
- `known-clients.test.ts`: origin matching is exact-origin (scheme+host), not substring.
- Page-source tests for `oauth-consent.vue` and the updated `account/mcp/index.vue`, following this repo's existing source-test convention (see `project-settings-delete.test.ts`).

**Manual verification gate** (both prior bugs in this area escaped unit tests entirely — they only cover extracted helpers, never the actual route): after implementation, run the dev server and curl the full chain — unauthenticated `GET /api/oauth/authorize` → `/login` redirect with correct relative `redirect` param → (simulate login) → `GET /api/oauth/authorize` again → 302 to `/oauth-consent` with correct query → `POST /api/oauth/consent` with `decision=approve` → 302 to `redirect_uri?code&state`. Confirm each hop's actual HTTP response, not just that vitest is green.
