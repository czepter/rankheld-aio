import { componentLogger } from "#server/infra/logger";
import {
  checkRedisRateLimitWithTimeout,
  createFallbackLimiter,
  rateLimitIpKey,
} from "#server/utils/rate-limit-safe";

const log = componentLogger("oauthTokenRateLimit");

/**
 * Per-IP rate limits (requests per minute) for the unauthenticated OAuth token
 * and revocation endpoints (`POST /api/oauth/token`, `POST /api/oauth/revoke`).
 * Generous enough for normal MCP logins and token refreshes while bounding floods.
 */
export const OAUTH_TOKEN_RATE_LIMITS = {
  token: 60,
  revoke: 60,
} as const;

export const OAUTH_TOKEN_WINDOW_SECONDS = 60;
const WAIT_MS = 500;

const fallback = createFallbackLimiter({
  windowSeconds: OAUTH_TOKEN_WINDOW_SECONDS,
  maxKeys: 2048,
});

/**
 * Returns `Retry-After` seconds when the client IP (`/64` for IPv6) exceeds
 * the OAuth token/revoke rate limit, otherwise `null`.
 */
export async function oauthTokenRetryAfterSeconds(
  scope: keyof typeof OAUTH_TOKEN_RATE_LIMITS,
  clientIp: string | undefined,
  nowMs: number = Date.now(),
): Promise<number | null> {
  if (!clientIp) return null;
  const rate = OAUTH_TOKEN_RATE_LIMITS[scope];
  const bucketKey = `oauth:${scope}:ip:${rateLimitIpKey(clientIp)}`;
  const outcome = await checkRedisRateLimitWithTimeout(
    bucketKey,
    rate,
    OAUTH_TOKEN_WINDOW_SECONDS,
    WAIT_MS,
  );
  if (outcome.ok) {
    return outcome.allowed
      ? null
      : Math.max(1, Math.ceil(OAUTH_TOKEN_WINDOW_SECONDS / rate));
  }
  log.warn(
    { err: outcome.error, scope },
    "oauth token rate limit Redis check failed; using in-process fallback",
  );
  return fallback.consumeKey(bucketKey, rate, nowMs);
}

/** Test-only reset for the in-process fallback buckets. */
export function __resetOAuthTokenFallbackForTests(): void {
  fallback.reset();
}
