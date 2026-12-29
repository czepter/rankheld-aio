// Verification-email resend endpoint.
//
// Always answers with the same `{ ok: true }` shape without leaking whether an
// account exists or whether SMTP succeeded, and enforces per-IP and per-email
// rate limits so the endpoint cannot be abused for mail-bombing.

import {
  createError,
  defineEventHandler,
  readBody,
  setResponseHeader,
} from "h3";

import { clientAddressOf } from "#server/utils/client-address";
import { resendVerificationRetryAfterSeconds } from "#server/utils/resend-verification-rate-limit";
import { handleServiceError } from "#server/utils/service-error-http";
import {
  resendVerification,
  type ResendVerificationInput,
} from "#server/services/auth/resend-verification";

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";

export default defineEventHandler(async (event) => {
  const body =
    ((await readBody(event).catch(() => ({}))) as ResendVerificationInput) ??
    {};

  const retryAfter = await resendVerificationRetryAfterSeconds(
    clientAddressOf(event),
    typeof body.email === "string" ? body.email : undefined,
  );
  if (retryAfter !== null) {
    setResponseHeader(event, "retry-after", retryAfter);
    throw createError({
      statusCode: 429,
      statusMessage: "Too many requests",
    });
  }

  try {
    return await resendVerification(
      body,
      baseURL,
      process.env.BETTER_AUTH_SECRET,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
