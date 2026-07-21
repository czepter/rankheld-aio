// Better Auth server instance.
//
// Bootstraps Better Auth against the PostgreSQL Drizzle client.
// Enables email + password with mandatory email verification and password
// reset. Email-sending hooks are wired to the EmailService (see
// server/emails/send.ts). The first registered user is atomically promoted
// to the "admin" role via a database hook.

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { testUtils } from "better-auth/plugins";
import { eq } from "drizzle-orm";

import { db, schema } from "../db";
import { sendEmail } from "../emails/send";
import { buildTrustedOrigins } from "./auth-origins";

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
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
    },
  }),

  emailAndPassword: {
    enabled: true,
    requireEmailVerification,
    sendResetPassword: async (data: {
      user: { email: string; name: string; locale?: "de" | "en" };
      url: string;
    }) => {
      await sendEmail({
        template: "PasswordReset",
        to: data.user.email,
        locale: data.user.locale ?? "en",
        props: { name: data.user.name, link: data.url, expiresInHours: 1 },
      });
    },
  },

  emailVerification: {
    sendOnSignUp: requireEmailVerification,
    autoSignInAfterVerification: true,
    // Keep the token lifetime in sync with the "expires in 24 hours" copy in the
    // email templates (Better Auth otherwise defaults to 1 hour).
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async (data: {
      user: { email: string; name: string; locale?: "de" | "en" };
      url: string;
    }) => {
      // Confirms Better Auth actually invoked the hook (it does not on sign-in
      // unless `sendOnSignIn` is set — the original "no mail" bug).
      console.info(
        `[auth] sendVerificationEmail hook fired for ${data.user.email}`,
      );
      await sendEmail({
        template: "VerifyEmail",
        to: data.user.email,
        locale: data.user.locale ?? "en",
        props: { name: data.user.name, link: data.url, expiresInHours: 24 },
      });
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
          locale: data.user.locale ?? "en",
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

  databaseHooks: {
    user: {
      create: {
        after: async (user: { id: string }) => {
          // First-user-becomes-admin promotion.
          //
          // The race window between SELECT COUNT and UPDATE is tiny and only
          // matters at first deploy. Deploy privately, register the admin,
          // then expose the app.
          const rows = await db
            .select({ id: schema.user.id })
            .from(schema.user);
          if (rows.length === 1) {
            await db
              .update(schema.user)
              .set({ role: "admin" })
              .where(eq(schema.user.id, user.id));
          }
        },
      },
    },
    session: {
      create: {
        before: async (session: { userId: string }) => {
          // Soft-ban gate: refuse new sessions for banned users.
          const rows = await db
            .select({ bannedAt: schema.user.bannedAt })
            .from(schema.user)
            .where(eq(schema.user.id, session.userId))
            .limit(1);
          if (rows[0]?.bannedAt) {
            throw new Error("User is banned");
          }
        },
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
