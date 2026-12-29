import { componentLogger } from "#server/infra/logger";
import {
  checkRedisRateLimitWithTimeout,
  createFallbackLimiter,
  rateLimitIpKey,
} from "#server/utils/rate-limit-safe";

const log = componentLogger("oauthRegisterRateLimit");

/**
 * Dynamic client registration (`POST /api/oauth/register`) is unauthenticated
 * per RFC 7591. Bound both per-IP bursts and total instance registrations so
 * an anonymous caller cannot flood `mcp_oauth_clients`.
 */
export const OAUTH_REGISTER_RATE_LIMITS = {
  ip: 10,
  global: 60,
} as const;

export const OAUTH_REGISTER_WINDOW_SECONDS = 600;
const WAIT_MS = 500;

const fallback = createFallbackLimiter({
  windowSeconds: OAUTH_REGISTER_WINDOW_SECONDS,
  maxKeys: 2048,
});

function retryAfterFor(rate: number): number {
  return Math.max(1, Math.ceil(OAUTH_REGISTER_WINDOW_SECONDS / rate));
}

/**
 * Returns Retry-After seconds when the caller or instance is over the dynamic
 * client registration limit, or `null` when allowed.
 */
export async function oauthRegisterRetryAfterSeconds(
  clientIp: string | undefined,
  nowMs: number = Date.now(),
): Promise<number | null> {
  let redisHealthy = true;

  if (clientIp) {
    const ipKey = rateLimitIpKey(clientIp);
    const bucketKey = `oauth:register:ip:${ipKey}`;
    const ipOutcome = await checkRedisRateLimitWithTimeout(
      bucketKey,
      OAUTH_REGISTER_RATE_LIMITS.ip,
      OAUTH_REGISTER_WINDOW_SECONDS,
      WAIT_MS,
    );
    if (ipOutcome.ok) {
      if (!ipOutcome.allowed) {
        return retryAfterFor(OAUTH_REGISTER_RATE_LIMITS.ip);
      }
    } else {
      redisHealthy = false;
      log.warn(
        { err: ipOutcome.error, scope: "ip" },
        "oauth register rate limit Redis check failed; using in-process fallback",
      );
      const ipFallbackWait = fallback.consumeKey(
        bucketKey,
        OAUTH_REGISTER_RATE_LIMITS.ip,
        nowMs,
      );
      if (ipFallbackWait !== null) return ipFallbackWait;
    }
  }

  if (!redisHealthy) {
    return fallback.consumeGlobal(OAUTH_REGISTER_RATE_LIMITS.global, nowMs);
  }

  const globalOutcome = await checkRedisRateLimitWithTimeout(
    "oauth:register:global:all",
    OAUTH_REGISTER_RATE_LIMITS.global,
    OAUTH_REGISTER_WINDOW_SECONDS,
    WAIT_MS,
  );
  if (globalOutcome.ok) {
    return globalOutcome.allowed
      ? null
      : retryAfterFor(OAUTH_REGISTER_RATE_LIMITS.global);
  }

  log.warn(
    { err: globalOutcome.error, scope: "global" },
    "oauth register rate limit Redis check failed; using in-process fallback",
  );
  return fallback.consumeGlobal(OAUTH_REGISTER_RATE_LIMITS.global, nowMs);
}

/** Test-only reset for the in-process fallback buckets. */
export function __resetOAuthRegisterFallbackForTests(): void {
  fallback.reset();
}
