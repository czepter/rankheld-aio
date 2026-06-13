# User Settings Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a routed user settings area with real subpages and an MCP setup guide.

**Architecture:** Split `/account` into section routes and a shared `AccountSettingsShell` wrapper. Keep existing Better Auth form behavior in the relevant subpages, and keep MCP setup as a user-facing guide based on existing `/api/mcp` and `/api/oauth/*` endpoints.

**Tech Stack:** Nuxt 4 pages/components, Vue 3 script setup, VeeValidate/Zod, Better Auth client, Tailwind utility classes, Vitest file-contract tests.

---

### Task 1: Add Route Contract Tests

**Files:**

- Create: `app/pages/account-settings.test.ts`

- [ ] Write tests asserting that `/account` redirects to `/account/profile`, each subpage uses `AccountSettingsShell`, the shell has unframed nav styling, and MCP setup includes ChatGPT Apps, Claude Code, Codex, custom client, OAuth, and scope copy.
- [ ] Run `rtk pnpm vitest run app/pages/account-settings.test.ts`.
- [ ] Confirm the tests fail because the routes and shell do not exist yet.

### Task 2: Add Shared Settings Shell

**Files:**

- Create: `app/components/app/AccountSettingsShell.vue`

- [ ] Implement the shared settings layout with auth middleware consumers, page title, signed-in email, sign-out action, and unframed side nav.
- [ ] The nav links should point to `/account/profile`, `/account/email`, `/account/security`, `/account/mcp`, `/account/mcp/setup`, and `/account/sessions`.

### Task 3: Split Existing Account Forms Into Routes

**Files:**

- Replace: `app/pages/account/index.vue`
- Create: `app/pages/account/profile.vue`
- Create: `app/pages/account/email.vue`
- Create: `app/pages/account/security.vue`
- Create: `app/pages/account/sessions.vue`

- [ ] Make `index.vue` redirect to `localePath("/account/profile")`.
- [ ] Move the profile, email, and password form behavior from the old page into the corresponding subpages.
- [ ] Add the sessions page as a limited current-session/sign-out page without fake connected-client management.

### Task 4: Add MCP Pages

**Files:**

- Create: `app/pages/account/mcp/index.vue`
- Create: `app/pages/account/mcp/setup.vue`

- [ ] Add the MCP overview page with server URL, OAuth endpoint summary, scopes, and setup-guide navigation.
- [ ] Add the setup page with copyable examples for ChatGPT Apps, Claude Code, Codex, and custom MCP clients.
- [ ] Use current origin plus fixed API paths so examples work across local, staging, and production.

### Task 5: Verify

**Files:**

- Existing project files only.

- [ ] Run `rtk pnpm vitest run app/pages/account-settings.test.ts`.
- [ ] Run `rtk pnpm typecheck`.
- [ ] Do not start a dev server.
