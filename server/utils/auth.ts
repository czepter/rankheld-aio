// Better Auth server instance.
//
// Bootstraps Better Auth against the PostgreSQL Drizzle client.
// Enables email + password with mandatory email verification and password
// reset. Email-sending hooks are wired to the EmailService (see
// server/emails/send.ts). The first registered user is atomically promoted
// to the "admin" role via a database hook.

import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";

import {
  afterSignUpCommit,
  assertUserNotBanned,
  authDatabase,
  promoteFirstUserToAdmin,
} from "#server/services/auth/bootstrap";

import { normalizeEmailLocale } from "../emails/i18n";
import { sendEmail } from "../emails/send";
import {
  afterAuthRequest,
  beforeAuthRequest,
  revokeBeforePasswordWrite,
} from "./auth-hooks";
import { buildTrustedOrigins } from "./auth-origins";
import {
  beforeAccountCreate,
  beforeUserCreate,
  beforeUserUpdate,
} from "./auth-registration";
import { clearSignInAccountRateLimit } from "./sign-in-rate-limit";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("auth");

function safeMailErrorMeta(error: unknown): {
  errorName: string;
  errorCode?: string;
  responseCode?: number;
} {
  if (!(error instanceof Error)) {
    return { errorName: typeof error };
  }
  const meta: {
    errorName: string;
    errorCode?: string;
    responseCode?: number;
  } = { errorName: error.name || "Error" };
  const extra = error as { code?: unknown; responseCode?: unknown };
  if (typeof extra.code === "string") meta.errorCode = extra.code;
  if (typeof extra.responseCode === "number") {
    meta.responseCode = extra.responseCode;
  }
  return meta;
}

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";

// Origins Better Auth accepts for CSRF/cookie checks. The reverse proxy
// serves the app on the bare host (no :3000), but BETTER_AUTH_URL may carry
// the internal port. List every public origin so the port mismatch between
// baseURL and the browser Origin header does not trip "Invalid origin".
const trustedOrigins = buildTrustedOrigins({
  baseURL,
  serviceURL: process.env.SERVICE_URL_APP,
  serviceFQDN: process.env.SERVICE_FQDN_APP,
  extraOrigins: process.env.BETTER_AUTH_TRUSTED_ORIGINS,
});
const requireEmailVerification =
  process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === "true" ||
  (process.env.NODE_ENV === "production" &&
    !!(process.env.SMTP_HOST ?? process.env.NUXT_SMTP_HOST));

// testUtils adds no HTTP routes — only a ctx.test.login() helper used by the
// dev-only auto-login endpoint (server/api/dev/auto-login.post.ts). Gated so
// it never exists in a production build.
const isDev = import.meta.dev && process.env.NODE_ENV !== "production";

export const auth = betterAuth({
  baseURL,
  trustedOrigins,
  secret: process.env.BETTER_AUTH_SECRET,
  plugins: isDev ? [testUtils()] : [],
  // Better Auth owns its four tables end to end, so it genuinely needs a
  // Drizzle client. That client is handed over from the repository layer,
  // where a database handle belongs — see
  // server/repositories/auth-adapter.repo.ts.
  database: authDatabase(),

  emailAndPassword: {
    enabled: true,
    requireEmailVerification,
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({ user }: { user: { email: string } }) => {
      await clearSignInAccountRateLimit(user.email);
    },
    sendResetPassword: async (data: {
      user: { email: string; name: string; locale?: "de" | "en" };
      url: string;
    }) => {
      void Promise.resolve()
        .then(() =>
          sendEmail({
            template: "PasswordReset",
            to: data.user.email,
            locale: normalizeEmailLocale(data.user.locale),
            props: { name: data.user.name, link: data.url, expiresInHours: 1 },
          }),
        )
        .catch((error: unknown) => {
          log.error(
            { template: "PasswordReset", ...safeMailErrorMeta(error) },
            "failed to send password reset email",
          );
        });
    },
  },

  emailVerification: {
    sendOnSignUp: requireEmailVerification,
    // Off: GET /verify-email would otherwise mint a session for the token's user
    // and overwrite the clicking browser's own session cookie (login CSRF).
    autoSignInAfterVerification: false,
    // Keep the token lifetime in sync with the "expires in 24 hours" copy in the
    // email templates (Better Auth otherwise defaults to 1 hour).
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async (data: {
      user: { email: string; name: string; locale?: "de" | "en" };
      url: string;
    }) => {
      // Confirms Better Auth actually invoked the hook (it does not on sign-in
      // unless `sendOnSignIn` is set — the original "no mail" bug).
      log.debug({ email: data.user.email }, "sendVerificationEmail hook fired");
      /* Sign-up runs in a transaction; SMTP must not hold it open. */
      await afterSignUpCommit(() =>
        sendEmail({
          template: "VerifyEmail",
          to: data.user.email,
          locale: normalizeEmailLocale(data.user.locale),
          props: { name: data.user.name, link: data.url, expiresInHours: 24 },
        }),
      );
    },
  },

  emailProvider: {
    sendEmail: async () => {
      // Noop. All email is sent via sendEmail() hooks above.
    },
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        defaultValue: "user",
        input: false,
      },
      bannedAt: {
        type: "date",
        required: false,
        input: false,
      },
      locale: {
        type: "string",
        required: false,
        input: true,
      },
    },
    changeEmail: {
      enabled: true,
      sendChangeEmailVerification: async (data: {
        user: { name: string; email: string; locale?: "de" | "en" };
        newEmail: string;
        url: string;
      }) => {
        await sendEmail({
          template: "EmailChange",
          to: data.newEmail,
          locale: normalizeEmailLocale(data.user.locale),
          props: {
            name: data.user.name,
            oldEmail: data.user.email,
            newEmail: data.newEmail,
            link: data.url,
            expiresInHours: 1,
          },
        });
      },
    },
  },

  hooks: { before: beforeAuthRequest, after: afterAuthRequest },

  databaseHooks: {
    account: {
      create: {
        before: async (account, context) => {
          await revokeBeforePasswordWrite(account, context);
          return beforeAccountCreate(account, context);
        },
      },
      update: { before: revokeBeforePasswordWrite },
    },
    user: {
      create: {
        before: beforeUserCreate,
        after: async (createdUser: { id: string }) => {
          await promoteFirstUserToAdmin(createdUser.id);
        },
      },
      update: {
        before: beforeUserUpdate,
      },
    },
    session: {
      create: {
        before: async (newSession: { userId: string }) => {
          await assertUserNotBanned(newSession.userId);
        },
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
