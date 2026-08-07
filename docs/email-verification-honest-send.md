# Fix: Verification email "sent" but never delivered (Better Auth)

A boilerplate-wide bug. Applies to any project using **Better Auth** email/password
with `requireEmailVerification` and a custom SMTP send hook.

## Symptom

- The "check your inbox" / verify-email-pending page shows a green **"Verification
  email sent."** confirmation, but **no email ever arrives**.
- **No error in the browser console** — the UI reports success.
- Often the address is blank in the body ("We sent a link to **.**") because the
  page had no email to show either.

## Root causes & findings

Two compounding bugs explain the symptom (1, 2); a third item (3) is a hardening
finding surfaced in code review of the fix.

### 1. Nothing is actually sent on the sign-in path

Better Auth only sends a verification email during a **sign-in attempt** when
`emailVerification.sendOnSignIn` is enabled. In the boilerplate it is **not** set,
so an unverified sign-in just throws `EMAIL_NOT_VERIFIED` and sends nothing:

```js
// node_modules/better-auth/dist/api/routes/sign-in.mjs
if (options?.emailAndPassword?.requireEmailVerification && !user.emailVerified) {
  if (!options?.emailVerification?.sendVerificationEmail)
    throw APIError.from("FORBIDDEN", EMAIL_NOT_VERIFIED);
  if (options?.emailVerification?.sendOnSignIn) {   // ⬅️ only sends if this is true
    ...send...
  }
  throw APIError.from("FORBIDDEN", EMAIL_NOT_VERIFIED);
}
```

The boilerplate's login page nonetheless redirected to
`/verify-email-pending?...&sent=1`, and the pending page treated `?sent=1` as
"already sent" and rendered success **without sending anything**. The confirmation
was effectively hardcoded.

### 2. SMTP errors are swallowed, so success is meaningless

Even when the hook _does_ run (sign-up, or `client.sendVerificationEmail()`), Better
Auth invokes it through `runInBackgroundOrAwait`, which **awaits but catches and
discards** the rejection:

```js
// node_modules/better-auth/dist/context/create-context.mjs
async runInBackgroundOrAwait(promise) {
  try {
    if (options.advanced?.backgroundTasks?.handler) { ... }
    else await promise;          // awaited…
  } catch (e) {
    logger.error("Failed to run background task:", e);   // …but error is swallowed
  }
}
```

Consequence: `client.sendVerificationEmail()` (and Better Auth's own sign-up send)
**resolve successfully even when SMTP throws**. You can never learn from the client
whether delivery actually happened. A misconfigured SMTP (wrong host/port/TLS, bad
creds) fails silently with only a server-side log line.

### 3. (Surfaced in review) the resend `callbackURL` is an open-redirect surface

Once you add a resend endpoint (the fix below), watch the `callbackURL` you forward
into the verification link. Better Auth redirects to that `callbackURL` after
verifying, so a caller-supplied, unvalidated value is a phishing pivot: an attacker
requests a verification email for a victim's address with
`callbackURL=https://evil.com` (or the protocol-relative `//evil.com`). The email
genuinely comes from your domain and the link is on your domain, but the
post-verification redirect lands on the attacker's site.

Better Auth's own `/verify-email` route does wrap the redirect in an `originCheck`
middleware (`use: [originCheck((ctx) => ctx.query.callbackURL)]`), so a redirect to an
untrusted origin is blocked _at verify time_. Don't rely on that alone: (a) it's
verify-time, not send-time — the hostile URL is already embedded in a link you
emailed, and (b) a single downstream guard is brittle. Validate `callbackURL` to
same-origin relative paths where you build the link (see `safeCallbackPath` in Step 1).

## Solution

Stop trusting Better Auth's send result for delivery confirmation. Add a small
server route that mints the **same verification token** Better Auth's `/verify-email`
endpoint expects, then calls your email service **directly with `await`** so real
SMTP failures surface. Have the pending page send through that route and show the
real outcome.

### Step 1 — Honest resend endpoint

`server/api/resend-verification.post.ts` (Nuxt/Nitro; adapt the handler shape to
your framework):

```ts
import { createEmailVerificationToken } from "better-auth/api";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { user as userTable } from "#server/db/schema.postgres";
import { sendEmail } from "#server/emails/send";

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
const VERIFY_EMAIL_EXPIRES_IN_HOURS = 24;

type ResendBody = { email?: string; callbackURL?: string };

// `callbackURL` is embedded in the link Better Auth redirects to after
// verifying. Only accept same-origin relative paths so an absolute or
// protocol-relative value (`https://evil.com`, `//evil.com`) can't turn a link
// on your own domain into an open redirect. Falls back to "/".
function safeCallbackPath(value: unknown): string {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
    ? value
    : "/";
}

export default defineEventHandler(async (event) => {
  const body = ((await readBody(event).catch(() => ({}))) as ResendBody) ?? {};
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email)
    throw createError({ statusCode: 400, statusMessage: "Missing email" });

  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret)
    throw createError({
      statusCode: 500,
      statusMessage: "Auth secret not configured",
    });

  const [account] = await db
    .select({
      name: userTable.name,
      email: userTable.email,
      emailVerified: userTable.emailVerified,
      locale: userTable.locale,
    })
    .from(userTable)
    .where(eq(userTable.email, email))
    .limit(1);

  // Enumeration-safe: silent success when there is nothing to send. Only a real,
  // unverified account triggers a delivery whose failure we surface.
  if (!account || account.emailVerified) return { ok: true };

  const token = await createEmailVerificationToken(
    secret,
    account.email,
    undefined,
    VERIFY_EMAIL_EXPIRES_IN_HOURS * 60 * 60,
  );
  const callbackURL = safeCallbackPath(body.callbackURL);
  const link = `${baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent(
    callbackURL,
  )}`;

  try {
    await sendEmail({
      template: "VerifyEmail",
      to: account.email,
      locale: account.locale ?? "en",
      props: {
        name: account.name,
        link,
        expiresInHours: VERIFY_EMAIL_EXPIRES_IN_HOURS,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown email delivery error";
    console.error("[resend-verification] SMTP delivery failed:", error);
    throw createError({
      statusCode: 502,
      statusMessage: "Email delivery failed",
      message,
    });
  }

  return { ok: true };
});
```

Why this works:

- The token is created with `createEmailVerificationToken(secret, email, undefined,
expiresIn)` — the exact JWT format Better Auth's `/verify-email` validates — and the
  URL matches `${baseURL}/verify-email?token=...&callbackURL=...`, so the link still
  verifies through Better Auth normally.
- `sendEmail` is awaited inside our own `try/catch`, so SMTP errors become a real
  `502` with a message instead of being swallowed.

### Step 2 — Pending page sends through the endpoint and shows the truth

```ts
async function send() {
  if (!email.value) {
    state.value = "error";
    errorMsg.value = "Missing email";
    return;
  }

  state.value = "sending";
  try {
    await $fetch("/api/resend-verification", {
      method: "POST",
      body: { email: email.value, callbackURL: localePath("/dashboard") },
    });
  } catch (error) {
    state.value = "error";
    errorMsg.value =
      (error as { data?: { message?: string } }).data?.message ??
      (error instanceof Error ? error.message : "Send failed");
    return;
  }
  state.value = "sent";
}
```

- **Delete the `?sent=1` shortcut** that rendered success without sending.
- A short-lived "recently sent" cookie still throttles auto-resends; the manual
  "Resend" button bypasses it.

### Step 3 — Login redirect no longer lies

```diff
- `${localePath("/verify-email-pending")}?email=${encodeURIComponent(email)}&sent=1`
+ `${localePath("/verify-email-pending")}?email=${encodeURIComponent(email)}`
```

The pending page now performs the (throttled) send and reports the real result, so
there is no `sent=1` flag to fake success.

### Step 4 — Make the token lifetime match the email copy

Better Auth defaults verification tokens to **1 hour**, but the templates usually say
"expires in 24 hours". Align them:

```ts
emailVerification: {
  sendOnSignUp: requireEmailVerification,
  expiresIn: 60 * 60 * 24, // match the "24 hours" promised in the email
  sendVerificationEmail: async (data) => { /* ... */ },
},
```

### Step 5 — Cover the guarantees with a unit test

The endpoint has security-relevant behavior worth pinning against regressions: it
must stay enumeration-safe, surface SMTP failures as `502`, and never embed an
unvalidated `callbackURL`. Mock `#server/db`, `#server/emails/send`,
`better-auth/api`, and `h3`, import the handler, and assert:

- missing email → `400`;
- unknown / already-verified email → `{ ok: true }` **and `sendEmail` not called**;
- unverified email → `sendEmail` called once with the expected link;
- `callbackURL` of `https://evil.com` / `//evil.com` → link falls back to `/`;
- `sendEmail` rejects → handler throws `502`.

## Files to change (per project)

| File                                                 | Change                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| `server/api/resend-verification.post.ts`             | **New.** Honest, awaited send (Step 1).                            |
| `app/pages/verify-email-pending.vue` (or equivalent) | Send via the endpoint; drop the `?sent=1` success branch (Step 2). |
| `app/pages/login.vue`                                | Remove `&sent=1` from the redirect (Step 3).                       |
| `server/utils/auth.ts`                               | Add `emailVerification.expiresIn: 60 * 60 * 24` (Step 4).          |
| `server/api/__tests__/resend-verification.test.ts`   | **New.** Lock in the guarantees (Step 5).                          |

## Verify the fix

1. **Validation:** `POST /api/resend-verification` with `{}` → `400 "Missing email"`.
2. **Routing/import:** `POST` with an email reaches the DB query (confirms
   `better-auth/api` loads and the route is wired).
3. **Honest failure:** point SMTP at a dead host and resend → UI shows a real error
   (e.g. `connect ECONNREFUSED`), server logs `[resend-verification] SMTP delivery
failed`.
4. **Happy path:** with working SMTP, the mail arrives and the verify link logs the
   user in.
5. `eslint` + typecheck + unit tests clean.

## Notes / caveats

- **Sign-up email still goes through Better Auth** (`sendOnSignUp`), which also
  swallows SMTP errors. It _attempts_ delivery (unlike the sign-in path), so it is
  usually not the failing case — but if you want sign-up to be honest too, disable
  `sendOnSignUp` and call this same endpoint right after `signUp.email()` succeeds.
- **Don't** "fix" this by only enabling `sendOnSignIn: true`. That makes the email
  send, but its failure is still swallowed by `runInBackgroundOrAwait` — you'd be back
  to a silent failure. The point is to own the awaited send.
- The endpoint is **enumeration-safe**: unknown or already-verified addresses get a
  silent `{ ok: true }`; only genuine unverified accounts can produce a `502`.
- Pin behavior to your Better Auth version. Verified against **better-auth 1.6.x**;
  re-check `sign-in.mjs` and `runInBackgroundOrAwait` if you upgrade.
