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
//
// The actual lookup/token-mint/send logic lives in
// #server/services/auth/resend-verification — this adapter only parses the
// request and translates ServiceError into the exact createError shapes the
// original inline handler used (statusMessage "Email delivery failed" for a
// 502, distinct from the underlying SMTP error carried in `message`).

import { createError, defineEventHandler, readBody } from "h3";

import { ServiceError } from "#server/services/errors";
import {
  resendVerification,
  type ResendVerificationInput,
} from "#server/services/auth/resend-verification";

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";

export default defineEventHandler(async (event) => {
  const body =
    ((await readBody(event).catch(() => ({}))) as ResendVerificationInput) ??
    {};

  try {
    return await resendVerification(
      body,
      baseURL,
      process.env.BETTER_AUTH_SECRET,
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      if (error.statusCode === 400) {
        throw createError({ statusCode: 400, statusMessage: "Missing email" });
      }
      if (error.statusCode === 500) {
        throw createError({
          statusCode: 500,
          statusMessage: "Auth secret not configured",
        });
      }
      if (error.statusCode === 502) {
        throw createError({
          statusCode: 502,
          statusMessage: "Email delivery failed",
          message: error.message,
        });
      }
      throw createError({ statusCode: error.statusCode });
    }
    throw error;
  }
});
