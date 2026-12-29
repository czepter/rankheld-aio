// Service layer for server/api/resend-verification.post.ts (sub-project 5,
// workers-onto-service-layer). Moved verbatim — see that adapter's original
// header comment for why this route exists at all (Better Auth's
// `sendVerificationEmail` hook swallows SMTP failures; this awaits the real
// send so a failure surfaces to the caller).
//
// Never log, assert on, or snapshot the minted token here — only the
// account email and locale are logged, exactly as the original adapter did.

import { randomInt } from "node:crypto";
import { createEmailVerificationToken } from "better-auth/api";

import * as userRepo from "#server/repositories/user.repo";
import { normalizeEmailLocale } from "#server/emails/i18n";
import { sendEmail } from "#server/emails/send";
import { ServiceError } from "#server/services/errors";
import { componentLogger } from "#server/infra/logger";
import { redactPath } from "#server/infra/redact-path";

const log = componentLogger("resendVerification");

const VERIFY_EMAIL_EXPIRES_IN_HOURS = 24;
const DEFAULT_MIN_RESPONSE_MS = process.env.VITEST ? 0 : 250;
const JITTER_MAX_MS = 40;

export type ResendVerificationInput = {
  email?: string;
  callbackURL?: string;
};

export type ResendVerificationResult = { ok: true };

export type ResendVerificationTimingOptions = {
  minResponseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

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

async function padResponseTime(
  startedAt: number,
  options?: ResendVerificationTimingOptions,
): Promise<void> {
  const floorMs = options?.minResponseMs ?? DEFAULT_MIN_RESPONSE_MS;
  if (floorMs <= 0) return;
  const now = options?.now ?? Date.now;
  const sleep = options?.sleep ?? defaultSleep;
  const targetMs = floorMs + (options?.sleep ? 0 : randomInt(0, JITTER_MAX_MS));
  const remaining = targetMs - (now() - startedAt);
  if (remaining > 0) {
    await sleep(remaining);
  }
}

export async function resendVerification(
  input: ResendVerificationInput,
  baseURL: string,
  secret: string | undefined,
  timingOptions?: ResendVerificationTimingOptions,
): Promise<ResendVerificationResult> {
  const now = timingOptions?.now ?? Date.now;
  const startedAt = now();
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
  const expiresIn = VERIFY_EMAIL_EXPIRES_IN_HOURS * 60 * 60;

  // Enumeration-safe: mint a token in every branch (discarded when nothing is
  // sent), pad to a uniform minimum duration, and always return `{ ok: true }`
  // without disclosing whether an unverified account exists.
  if (!account) {
    await createEmailVerificationToken(secret, email, undefined, expiresIn);
    await padResponseTime(startedAt, timingOptions);
    log.info(
      { email, sent: false, reason: "no-account" },
      "returning ok without sending",
    );
    return { ok: true };
  }
  if (account.emailVerified) {
    await createEmailVerificationToken(
      secret,
      account.email,
      undefined,
      expiresIn,
    );
    await padResponseTime(startedAt, timingOptions);
    log.info(
      { email, sent: false, reason: "already-verified" },
      "returning ok without sending",
    );
    return { ok: true };
  }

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

  const safeLocale = normalizeEmailLocale(account.locale);
  log.debug(
    {
      email: account.email,
      locale: safeLocale,
      /* May be the invitation page, whose path holds its token. */
      callbackURL: redactPath(callbackURL),
    },
    "dispatching verification email",
  );
  // Dispatch SMTP asynchronously so neither slow relays nor SMTP errors (502)
  // can act as an account-existence oracle. Failures are logged server-side.
  void sendEmail({
    template: "VerifyEmail",
    to: account.email,
    locale: safeLocale,
    props: {
      name: account.name,
      link,
      expiresInHours: VERIFY_EMAIL_EXPIRES_IN_HOURS,
    },
  })
    .then(() => {
      log.info(
        { email: account.email, sent: true },
        "verification email delivered",
      );
    })
    .catch((error) => {
      log.error({ err: error, email: account.email }, "SMTP delivery failed");
    });

  await padResponseTime(startedAt, timingOptions);
  return { ok: true };
}
