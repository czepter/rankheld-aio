import { createHash } from "node:crypto";

import { componentLogger } from "#server/infra/logger";
import { getRateLimiter, type RateLimiter } from "#server/utils/rate-limiter";

const log = componentLogger("signInRateLimit");

/**
 * Per-account failed sign-in budget on `/sign-in/email` (in addition to the
 * per-IP rate limit): 10 failed attempts within a 15-minute fixed window.
 * Once exhausted, further attempts receive 429 until the window expires or the
 * user resets their password.
 */
export const SIGN_IN_ACCOUNT_MAX_FAILURES = 10;
export const SIGN_IN_ACCOUNT_WINDOW_SECONDS = 15 * 60;
const WAIT_MS = 500;

export type SignInAccountReservation =
  | { allowed: true; reserved: boolean; bucketKey: string | null }
  | { allowed: false; retryAfter: number };

/**
 * Hashes the normalized email address so raw addresses never appear in Redis
 * keys or rate-limit logs.
 */
export function signInAccountBucketKey(rawEmail: unknown): string | null {
  if (typeof rawEmail !== "string") return null;
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) return null;
  const digest = createHash("sha256").update(normalized).digest("hex");
  return `sign-in:email:${digest}`;
}

async function withRedisTimeout<T>(
  operation: (limiter: RateLimiter) => Promise<T>,
  waitMs = WAIT_MS,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const redisPromise = getRateLimiter().then((limiter) => {
    if (typeof limiter.isReady === "function" && !limiter.isReady()) {
      throw new Error("Redis is not ready");
    }
    return operation(limiter);
  });
  // Prevent unhandledRejection if Redis rejects after the timeout wins.
  redisPromise.catch(() => {});

  try {
    const value = await Promise.race([
      redisPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("Redis did not answer"));
        }, waitMs);
      }),
    ]);
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      error: timedOut ? new Error("Redis did not answer") : error,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Atomically reserves one attempt slot before credential verification so
 * concurrent requests cannot bypass the 10-attempt ceiling. Fails open when
 * Redis is unreachable so sign-in remains available under the IP limit.
 */
export async function reserveSignInAccountAttempt(
  rawEmail: unknown,
): Promise<SignInAccountReservation> {
  const bucketKey = signInAccountBucketKey(rawEmail);
  if (!bucketKey) {
    return { allowed: true, reserved: false, bucketKey: null };
  }

  const outcome = await withRedisTimeout((limiter) =>
    limiter.consumeFixedWindow(
      bucketKey,
      SIGN_IN_ACCOUNT_MAX_FAILURES,
      SIGN_IN_ACCOUNT_WINDOW_SECONDS,
    ),
  );

  if (!outcome.ok) {
    log.warn(
      {
        errorName:
          outcome.error instanceof Error
            ? outcome.error.name
            : typeof outcome.error,
      },
      "sign-in account rate limit Redis check failed; continuing under IP limit",
    );
    return { allowed: true, reserved: false, bucketKey: null };
  }

  if (!outcome.value.allowed) {
    return { allowed: false, retryAfter: outcome.value.retryAfter };
  }

  return { allowed: true, reserved: true, bucketKey };
}

/** Releases a previously reserved slot when a request did not fail auth. */
export async function releaseSignInAccountAttempt(
  bucketKey: string,
): Promise<void> {
  const outcome = await withRedisTimeout((limiter) =>
    limiter.releaseFixedWindow(bucketKey),
  );
  if (!outcome.ok) {
    log.warn(
      {
        errorName:
          outcome.error instanceof Error
            ? outcome.error.name
            : typeof outcome.error,
      },
      "failed to release sign-in account rate limit slot",
    );
  }
}

/** Clears the per-account failure counter by precomputed bucket key. */
export async function clearSignInAccountRateLimitByKey(
  bucketKey: string,
): Promise<void> {
  const outcome = await withRedisTimeout((limiter) => limiter.reset(bucketKey));
  if (!outcome.ok) {
    log.warn(
      {
        errorName:
          outcome.error instanceof Error
            ? outcome.error.name
            : typeof outcome.error,
      },
      "failed to clear sign-in account rate limit counter",
    );
  }
}

/** Clears the per-account failure counter for an email address (e.g. after password reset). */
export async function clearSignInAccountRateLimit(
  rawEmail: unknown,
): Promise<void> {
  const bucketKey = signInAccountBucketKey(rawEmail);
  if (!bucketKey) return;
  await clearSignInAccountRateLimitByKey(bucketKey);
}
