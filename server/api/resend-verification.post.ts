// Honest verification-email resend.
//
// Better Auth runs its `sendVerificationEmail` hook through
// `runInBackgroundOrAwait`, which awaits the promise but *swallows* any
// rejection (it logs and resolves). As a result `client.sendVerificationEmail`
// — and Better Auth's own sign-in/sign-up sends — always report success even
// when SMTP delivery fails. That is why the pending page could claim a mail was
// sent while nothing arrived.
//
// This route mints the exact verification token Better Auth's `/verify-email`
// endpoint expects, then calls the EmailService directly and *awaits* it, so a
// real SMTP failure surfaces to the caller instead of being hidden.

import { createEmailVerificationToken } from "better-auth/api";
import { eq } from "drizzle-orm";
import { createError, defineEventHandler, readBody } from "h3";

import { db } from "#server/db";
import { user as userTable } from "#server/db/schema.postgres";
import { sendEmail } from "#server/emails/send";

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
const VERIFY_EMAIL_EXPIRES_IN_HOURS = 24;

type ResendBody = { email?: string; callbackURL?: string };

// Only accept same-origin relative paths for the post-verification redirect.
// `callbackURL` is embedded in the link Better Auth redirects to after
// verifying, so an absolute or protocol-relative value (`https://evil.com`,
// `//evil.com`) would turn a link on our own domain into an open redirect.
// Mirrors the `redirect` check in app/pages/login.vue; falls back to "/".
function safeCallbackPath(value: unknown): string {
  if (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
  ) {
    return value;
  }
  return "/";
}

export default defineEventHandler(async (event) => {
  const body = ((await readBody(event).catch(() => ({}))) as ResendBody) ?? {};
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  console.info(
    `[resend-verification] request received email=${email || "(none)"}`,
  );
  if (!email) {
    console.warn("[resend-verification] rejected: missing email in body");
    throw createError({ statusCode: 400, statusMessage: "Missing email" });
  }

  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    console.error(
      "[resend-verification] rejected: BETTER_AUTH_SECRET is not set",
    );
    throw createError({
      statusCode: 500,
      statusMessage: "Auth secret not configured",
    });
  }

  const rows = await db
    .select({
      name: userTable.name,
      email: userTable.email,
      emailVerified: userTable.emailVerified,
      locale: userTable.locale,
    })
    .from(userTable)
    .where(eq(userTable.email, email))
    .limit(1);
  const account = rows[0];

  // Enumeration-safe: report success without sending when there is nothing to
  // send. Only a real, still-unverified account triggers an actual delivery —
  // and that delivery's failure is the one we deliberately surface below.
  if (!account) {
    console.info(
      `[resend-verification] no account for email=${email} — returning ok without sending`,
    );
    return { ok: true, sent: false };
  }
  if (account.emailVerified) {
    console.info(
      `[resend-verification] account email=${email} already verified — returning ok without sending`,
    );
    return { ok: true, sent: false };
  }

  const expiresIn = VERIFY_EMAIL_EXPIRES_IN_HOURS * 60 * 60;
  const token = await createEmailVerificationToken(
    secret,
    account.email,
    undefined,
    expiresIn,
  );
  const callbackURL = safeCallbackPath(body.callbackURL);
  const link = `${baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent(
    callbackURL,
  )}`;

  console.info(
    `[resend-verification] sending verification email to=${account.email} locale=${account.locale ?? "en"} callbackURL=${callbackURL}`,
  );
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

  console.info(
    `[resend-verification] verification email delivered to=${account.email}`,
  );
  return { ok: true, sent: true };
});
