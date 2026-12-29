import { createHash } from "node:crypto";

import { componentLogger } from "#server/infra/logger";
import {
  checkRedisRateLimitWithTimeout,
  createFallbackLimiter,
  rateLimitIpKey,
} from "#server/utils/rate-limit-safe";

const log = componentLogger("resendVerificationRateLimit");

/**
 * Limits for unauthenticated verification-email resends: bounded both per
 * client IP (`/64` for IPv6) and per normalized target email address (hashed).
 */
export const RESEND_VERIFICATION_RATE_LIMITS = {
  ip: 15,
  email: 5,
} as const;

export const RESEND_VERIFICATION_WINDOW_SECONDS = 600;
const WAIT_MS = 500;

const fallback = createFallbackLimiter({
  windowSeconds: RESEND_VERIFICATION_WINDOW_SECONDS,
  maxKeys: 2048,
});

function retryAfterFor(rate: number): number {
  return Math.max(1, Math.ceil(RESEND_VERIFICATION_WINDOW_SECONDS / rate));
}

function hashNormalizedEmail(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/**
 * Returns `Retry-After` seconds when either the per-IP or per-email resend
 * limit is exhausted, otherwise `null`.
 */
export async function resendVerificationRetryAfterSeconds(
  clientIp: string | undefined,
  rawEmail: string | undefined,
  nowMs: number = Date.now(),
): Promise<number | null> {
  let redisHealthy = true;

  if (clientIp) {
    const ipKey = rateLimitIpKey(clientIp);
    const bucketKey = `resend-verification:ip:${ipKey}`;
    const outcome = await checkRedisRateLimitWithTimeout(
      bucketKey,
      RESEND_VERIFICATION_RATE_LIMITS.ip,
      RESEND_VERIFICATION_WINDOW_SECONDS,
      WAIT_MS,
    );
    if (outcome.ok) {
      if (!outcome.allowed) {
        return retryAfterFor(RESEND_VERIFICATION_RATE_LIMITS.ip);
      }
    } else {
      redisHealthy = false;
      log.warn(
        { err: outcome.error, scope: "ip" },
        "resend-verification rate limit Redis check failed; using in-process fallback",
      );
      const wait = fallback.consumeKey(
        bucketKey,
        RESEND_VERIFICATION_RATE_LIMITS.ip,
        nowMs,
      );
      if (wait !== null) return wait;
    }
  }

  const normalizedEmail =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!normalizedEmail) return null;

  const emailBucketKey = `resend-verification:email:${hashNormalizedEmail(normalizedEmail)}`;
  if (!redisHealthy) {
    return fallback.consumeKey(
      emailBucketKey,
      RESEND_VERIFICATION_RATE_LIMITS.email,
      nowMs,
    );
  }

  const emailOutcome = await checkRedisRateLimitWithTimeout(
    emailBucketKey,
    RESEND_VERIFICATION_RATE_LIMITS.email,
    RESEND_VERIFICATION_WINDOW_SECONDS,
    WAIT_MS,
  );
  if (emailOutcome.ok) {
    return emailOutcome.allowed
      ? null
      : retryAfterFor(RESEND_VERIFICATION_RATE_LIMITS.email);
  }

  log.warn(
    { err: emailOutcome.error, scope: "email" },
    "resend-verification rate limit Redis check failed; using in-process fallback",
  );
  return fallback.consumeKey(
    emailBucketKey,
    RESEND_VERIFICATION_RATE_LIMITS.email,
    nowMs,
  );
}

/** Test-only reset for the in-process fallback buckets. */
export function __resetResendVerificationFallbackForTests(): void {
  fallback.reset();
}
