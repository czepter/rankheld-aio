// Service layer for server/api/resend-verification.post.ts (sub-project 5,
// workers-onto-service-layer). Moved verbatim — see that adapter's original
// header comment for why this route exists at all (Better Auth's
// `sendVerificationEmail` hook swallows SMTP failures; this awaits the real
// send so a failure surfaces to the caller).
//
// Never log, assert on, or snapshot the minted token here — only the
// account email and locale are logged, exactly as the original adapter did.

import { createEmailVerificationToken } from "better-auth/api";

import * as userRepo from "#server/repositories/user.repo";
import { sendEmail } from "#server/emails/send";
import { ServiceError } from "#server/services/errors";
import { componentLogger } from "#server/infra/logger";
import { redactPath } from "#server/infra/redact-path";

const log = componentLogger("resendVerification");

const VERIFY_EMAIL_EXPIRES_IN_HOURS = 24;

export type ResendVerificationInput = {
  email?: string;
  callbackURL?: string;
};

export type ResendVerificationResult = { ok: true; sent: boolean };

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

export async function resendVerification(
  input: ResendVerificationInput,
  baseURL: string,
  secret: string | undefined,
): Promise<ResendVerificationResult> {
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  log.debug({ email: email || null }, "resend-verification request received");
  if (!email) {
    log.warn("rejected: no email in the request body");
    throw new ServiceError(400, "Missing email");
  }

  if (!secret) {
    log.error("rejected: BETTER_AUTH_SECRET is not set");
    throw new ServiceError(500, "Auth secret not configured");
  }

  const account = await userRepo.findByEmailForVerification(email);

  // Enumeration-safe: report success without sending when there is nothing to
  // send. Only a real, still-unverified account triggers an actual delivery —
  // and that delivery's failure is the one we deliberately surface below.
  if (!account) {
    log.info(
      { email, sent: false, reason: "no-account" },
      "returning ok without sending",
    );
    return { ok: true, sent: false };
  }
  if (account.emailVerified) {
    log.info(
      { email, sent: false, reason: "already-verified" },
      "returning ok without sending",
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
  const callbackURL = safeCallbackPath(input.callbackURL);
  const link = `${baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent(
    callbackURL,
  )}`;

  log.debug(
    {
      email: account.email,
      locale: account.locale ?? "en",
      /* May be the invitation page, whose path holds its token. */
      callbackURL: redactPath(callbackURL),
    },
    "sending the verification email",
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
    // Log the raw SMTP error server-side only. Forwarding `error.message`
    // to the client would disclose mail-relay hostnames/config — the rest
    // of the codebase already suppresses `error.message` for statusCode >=
    // 500, so this ServiceError carries a fixed, client-safe message instead.
    log.error({ err: error, email: account.email }, "SMTP delivery failed");
    throw new ServiceError(502, "Email delivery failed");
  }

  log.info(
    { email: account.email, sent: true },
    "verification email delivered",
  );
  return { ok: true, sent: true };
}
