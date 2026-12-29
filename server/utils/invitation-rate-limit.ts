import { componentLogger } from "#server/infra/logger";
import {
  checkRedisRateLimitWithTimeout,
  createFallbackLimiter,
  rateLimitIpKey,
} from "#server/utils/rate-limit-safe";

const log = componentLogger("invitationRateLimit");

/**
 * Per-IP rate limit for the unauthenticated invitation preview endpoint
 * (`GET /api/invitations/[token]`). IPv6 addresses are grouped by `/64`.
 */
export const INVITATION_PREVIEW_RATE_LIMIT = 30;
export const INVITATION_PREVIEW_WINDOW_SECONDS = 60;
const WAIT_MS = 500;

const fallback = createFallbackLimiter({
  windowSeconds: INVITATION_PREVIEW_WINDOW_SECONDS,
  maxKeys: 2048,
});

/**
 * Returns `Retry-After` seconds when the client IP exceeds the invitation
 * preview rate limit, otherwise `null`.
 */
export async function invitationPreviewRetryAfterSeconds(
  clientIp: string | undefined,
  nowMs: number = Date.now(),
): Promise<number | null> {
  if (!clientIp) return null;
  const bucketKey = `invitation:preview:ip:${rateLimitIpKey(clientIp)}`;
  const outcome = await checkRedisRateLimitWithTimeout(
    bucketKey,
    INVITATION_PREVIEW_RATE_LIMIT,
    INVITATION_PREVIEW_WINDOW_SECONDS,
    WAIT_MS,
  );
  if (outcome.ok) {
    return outcome.allowed
      ? null
      : Math.max(
          1,
          Math.ceil(
            INVITATION_PREVIEW_WINDOW_SECONDS / INVITATION_PREVIEW_RATE_LIMIT,
          ),
        );
  }
  log.warn(
    { err: outcome.error },
    "invitation preview rate limit Redis check failed; using in-process fallback",
  );
  return fallback.consumeKey(bucketKey, INVITATION_PREVIEW_RATE_LIMIT, nowMs);
}

/** Test-only reset for the in-process fallback buckets. */
export function __resetInvitationPreviewFallbackForTests(): void {
  fallback.reset();
}
