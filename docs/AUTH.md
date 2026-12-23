# Auth Module

Authentication for this boilerplate is built on **[Better Auth](https://better-auth.com)** against PostgreSQL via the Drizzle adapter. Email + password with mandatory verification, password reset, email change, soft-ban, and first-user-becomes-admin.

This doc covers the module layout, the design decisions, the **full change history** over the project, and — most importantly — **what to change when porting to another app built from this boilerplate** (the reverse-proxy `trustedOrigins` gotcha).

---

## File map

| File                                                  | Role                                                                                                                                                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/utils/auth.ts`                                | Better Auth server instance. Email hooks, additional user fields, database hooks (admin promotion, ban gate), `trustedOrigins`.                                                                |
| `server/api/auth/[...all].ts`                         | Catch-all route that mounts Better Auth's handler onto Nitro.                                                                                                                                  |
| `app/lib/auth-client.ts`                              | Better Auth Vue client. Importable from middleware (not just composables). Absolute `baseURL` on server, same-origin in browser.                                                               |
| `app/composables/useAuth.ts`                          | Thin reactive wrapper: `session`, `user`, `isAuthenticated`, `isAdmin`, `isPending`, plus `signUp`/`signIn`/`signOut` and the raw `client`.                                                    |
| `app/middleware/auth.ts`                              | Route guard: session → email-verified → onboarding gates.                                                                                                                                      |
| `app/middleware/sensitive-auth-query.global.ts`       | **Global**, runs on every route. Strips sensitive keys (`password`, `email`, `phone`, reset/verify tokens — see `app/utils/sensitive-query.ts`) from the URL query via a `replace` navigation. |
| `app/layouts/auth.vue`                                | Layout for login/register/reset pages.                                                                                                                                                         |
| `server/utils/__tests__/sensitive-auth-query.test.ts` | Tests.                                                                                                                                                                                         |

---

## Design decisions

- **No DB-level enums.** `role` is a `TEXT` column; the enum lives in TS/Zod. (Project-wide rule.)
- **`additionalFields` mirrored on client.** `auth-client.ts` re-declares `locale` via `inferAdditionalFields` so typed `signUp`/`updateUser` accept it — without pulling server code into the client bundle.
- **Two verification gates.** Better Auth's hard `requireEmailVerification` (blocks session creation) plus a _soft_ gate in `middleware/auth.ts` that lets an unverified session exist but parks the user on `/verify-email-pending`. The pending page does the throttled resend, so middleware only redirects — avoids the SSR+hydration double-send.
- **Unverified email handed off via cookie, not URL.** Under the _hard_ gate a sign-in creates no session, so `/login` must tell `/verify-email-pending` _which_ address to resend to. It can't use the URL (the global `sensitive-auth-query` middleware strips `email`) and there's no session to read it from — so it writes a short-lived `vep_email` cookie (same channel as the `vep_sent` throttle cookie) and the pending page reads it. See the gotcha below.
- **First-user-becomes-admin** via a `databaseHooks.user.create.after` `COUNT`-then-`UPDATE`. Race window is tiny; deploy privately, register admin, then expose.
- **Registration by invitation** (on by default, [ADR-014](architecture/decisions/ADR-014-account-invitations-and-quota.md)). The sign-up body carries `invitationToken`; the hooks live in `server/utils/auth-registration.ts`. The adapter runs with real transactions, so user, account and quota are written together. Without an admission, `databaseHooks.user.create.before` refuses every other way of creating a user.
- **Soft-ban** via `databaseHooks.session.create.before` throwing for users with `bannedAt` set.
- **Email is decoupled.** Better Auth's `sendEmail` is a noop; all mail flows through `server/emails/send.ts` (nodemailer + MJML).

---

## ⚠️ Porting checklist (read this first)

The bug that bites every app from this boilerplate: **Better Auth rejects requests whose `Origin` header doesn't match `baseURL`** — `ERROR [Better Auth]: Invalid origin: <url>`. Behind a reverse proxy the browser hits the **bare host** (`https://app.example.com`) while `BETTER_AUTH_URL` often carries the **internal port** (`:3000`). Scheme/host/**port** mismatch = different origin = rejected.

### 1. Code — `server/utils/auth.ts`

Build a `trustedOrigins` list and pass it to `betterAuth({ ... })`:

```ts
const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";

// Origins Better Auth accepts for CSRF/cookie checks. The reverse proxy serves
// the app on the bare host (no :3000), but BETTER_AUTH_URL may carry the
// internal port. List every public origin so the port mismatch between baseURL
// and the browser Origin header does not trip "Invalid origin".
const trustedOrigins = Array.from(
  new Set(
    [
      baseURL,
      process.env.SERVICE_URL_APP,
      process.env.SERVICE_FQDN_APP && `https://${process.env.SERVICE_FQDN_APP}`,
      ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",") ?? []),
    ]
      .map((origin) => origin?.trim())
      .filter((origin): origin is string => !!origin),
  ),
);

export const auth = betterAuth({
  baseURL,
  trustedOrigins,
  // ...rest
});
```

### 2. Env — deploy config

```dotenv
# Bare public host. NOT the :3000 variant.
BETTER_AUTH_URL=${SERVICE_URL_APP}        # https://app.example.com
```

Using the `:3000` URL doesn't only cause the origin error — `baseURL` also seeds **email verify/reset links and OAuth redirects**, so those would point at `:3000` too. Fix the env even after the code change.

### 3. Per-app adjustments

- **Env var names** (`SERVICE_URL_APP`, `SERVICE_FQDN_APP`) are Coolify-injected. On other hosts, swap them for whatever exposes the public URL — or skip them entirely and just set `BETTER_AUTH_TRUSTED_ORIGINS=https://app.example.com`.
- **Multiple domains** (apex + www, custom domains, staging): comma-list them in `BETTER_AUTH_TRUSTED_ORIGINS`.
- **No proxy / single origin** (browser host == `BETTER_AUTH_URL`, no port skew): the code change is harmless but optional; fixing `BETTER_AUTH_URL` alone is enough.

### 4. Verify

Load the login page and submit from the public domain. Watch logs for `ERROR [Better Auth]: Invalid origin`. Gone after redeploy = fixed.

---

## Required environment

| Var                                        | Purpose                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                       | Signing secret (base64).                                                              |
| `BETTER_AUTH_URL`                          | Public base URL — **bare host, no internal port**.                                    |
| `BETTER_AUTH_TRUSTED_ORIGINS`              | Optional comma-list of extra accepted origins.                                        |
| `AUTH_REQUIRE_EMAIL_VERIFICATION`          | `true` forces the hard gate; otherwise auto-on in production when SMTP is configured. |
| `NUXT_SMTP_*` / `SMTP_*`, `NUXT_MAIL_FROM` | Mail transport for verification/reset/change emails.                                  |
| `DATABASE_URL` (Postgres)                  | Better Auth Drizzle adapter (`provider: "pg"`).                                       |

---

## Gotcha — sign-in silently dead-ends for unverified users

**Symptom.** With the hard gate on (prod: `NODE_ENV=production` + SMTP set), submitting login as an _unverified_ user does nothing: `403 EMAIL_NOT_VERIFIED`, no toast, no navigation — you stay on `/login`.

**Root cause.** Two features collide. `/login` routes the unverified user to the waiting room with `/verify-email-pending?email=…`, but the **global** `sensitive-auth-query.global.ts` middleware lists `email` as sensitive and strips it from _every_ query (via a `replace` nav). The waiting room then arrives with no `email`, and under the hard gate there's **no session** to recover it from, so its `onMounted` falls through to `router.replace('/login')` → bounce loop.

Live navigation trail that pinned it:

```
/login → replace:/verify-email-pending  (email stripped by middleware)
       → replace:/login                 (no email, no session → bounce)
```

Note the diagnostic tell: the final URL is **`/login` with no `?redirect=` query**. A middleware bounce from `/dashboard` (the "logged in but no session" path) would have left `?redirect=/dashboard`; a clean `/login` is the waiting room's _own_ `router.replace('/login')`, which is what isolated the bounce to `/verify-email-pending`.

**Fix.** Hand the address off via the `vep_email` cookie instead of the URL (commit `bf3882a`, PR #8). Keeps email out of the URL as the middleware intends, and survives the absence of a session.

**Watch for this when** adding any auth redirect that needs to carry `email`/`phone`/`password`/a token through the URL — the global stripper will silently eat it. Use a cookie (or a non-sensitive opaque key), never a sensitive query param.

---

## Change history

Project-relevant commits touching the auth module (t3 checkpoints omitted):

| Date       | Commit    | Change                                                                                                                                                                                                                            |
| ---------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-05-28 | `8e70600` | **Auth module introduced.** Better Auth server instance, Drizzle pg adapter, email+password, verification/reset hooks, additional fields, admin-promotion + ban database hooks.                                                   |
| 2026-06-01 | `88b9bc6` | Standardized local dev port (`localhost:9999` fallback).                                                                                                                                                                          |
| 2026-06-03 | `65df774` | Simplified register flow + onboarding wired into the post-login gate.                                                                                                                                                             |
| 2026-06-04 | `119360d` | Local SMTP env support; email verification auto-enables in prod when SMTP present.                                                                                                                                                |
| 2026-06-09 | `78a1d17` | Removed SQLite support — Postgres-only adapter.                                                                                                                                                                                   |
| 2026-06-09 | `2c924b8` | **`trustedOrigins` fix** — accept proxy origin, resolve `Invalid origin` behind reverse proxy.                                                                                                                                    |
| 2026-06-10 | `bf3882a` | **Unverified sign-in unblocked** (PR #8). `sensitive-auth-query` was stripping `email` from the `/verify-email-pending` handoff → bounce loop back to `/login`. Pass it via the `vep_email` cookie instead. See the gotcha above. |
