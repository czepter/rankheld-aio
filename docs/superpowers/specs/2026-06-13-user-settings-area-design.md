# User Settings Area Design

## Goal

Create a real user settings area with dedicated subpages for profile, email, security, MCP access, MCP setup, and sessions.

## Scope

The existing `/account` route becomes an authenticated settings entry point that redirects to `/account/profile`. Each settings section gets its own Nuxt page under `app/pages/account/`. A shared settings shell component renders the page heading, signed-in account context, sign-out action, and an unframed section nav.

## Routes

- `/account/profile`: profile name form and current email summary.
- `/account/email`: email change form.
- `/account/security`: password change form that revokes other sessions through Better Auth.
- `/account/mcp`: MCP/OAuth overview with server URL, OAuth endpoints, available scopes, and a link to setup.
- `/account/mcp/setup`: setup guide for ChatGPT Apps, Claude Code, Codex, and custom MCP clients.
- `/account/sessions`: session/access page with current account context and sign-out. It must not pretend to list active OAuth clients until a real listing API exists.

## UI

Use the approved Option B direction. The internal settings nav is unframed: no containing card, border, or background. Active nav state uses primary text and a thin accent line. Main content remains in focused panels/cards that match the existing dark prototype UI.

## Data Flow

Reuse `useAuth()` and Better Auth client methods currently used by `app/pages/account/index.vue`: `updateUser`, `changeEmail`, `changePassword`, `signOut`, and `session.refetch`. MCP setup values are derived from the current browser origin for deployed/local correctness, with `/api/mcp` and `/api/oauth/*` paths matching the existing server implementation.

## Error Handling

Keep current toast behavior for profile, email, and password operations. MCP setup copy actions should use local clipboard APIs and show success/failure toasts. The sessions page should clearly state the current limitation instead of exposing non-functional revoke controls.

## Testing

Add Vitest file-contract tests for the account settings routes, shared shell, redirect, unframed nav, and MCP setup guide content. Run the targeted test and typecheck after implementation.
