import { componentLogger } from "#server/infra/logger";
import {
  checkRedisRateLimitWithTimeout,
  rateLimitIpKey,
} from "#server/utils/rate-limit-safe";

const log = componentLogger("shareRateLimit");

/**
 * Requests per minute on the public share route: per visitor address, and per
 * link for all visitors together. Never keyed on the token.
 */
export const SHARE_RATE_LIMITS = { ip: 60, link: 600 } as const;
const WINDOW_SECONDS = 60;
/** ioredis never settles a command while it is disconnected. */
const WAIT_MS = 500;

/**
 * Seconds to wait when the bucket is empty, otherwise null. Fails open: a
 * Redis outage must not take shared pages down.
 */
export async function shareRetryAfterSeconds(
  scope: keyof typeof SHARE_RATE_LIMITS,
  id: string,
): Promise<number | null> {
  const rate = SHARE_RATE_LIMITS[scope];
  const normalizedId = scope === "ip" ? rateLimitIpKey(id) : id;
  const outcome = await checkRedisRateLimitWithTimeout(
    `share:${scope}:${normalizedId}`,
    rate,
    WINDOW_SECONDS,
    WAIT_MS,
  );
  if (outcome.ok) {
    return outcome.allowed ? null : Math.ceil(WINDOW_SECONDS / rate);
  }
  log.warn({ err: outcome.error, scope }, "share rate limit check failed");
  return null;
}
