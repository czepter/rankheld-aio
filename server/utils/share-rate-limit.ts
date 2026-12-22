import { componentLogger } from "#server/infra/logger";
import { getRateLimiter } from "#server/utils/rate-limiter";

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { allowed } = await Promise.race([
      getRateLimiter().then((limiter) =>
        limiter.checkRateLimit(`share:${scope}:${id}`, 1, rate, WINDOW_SECONDS),
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Redis did not answer")),
          WAIT_MS,
        );
      }),
    ]);
    return allowed ? null : Math.ceil(WINDOW_SECONDS / rate);
  } catch (error) {
    log.warn({ err: error, scope }, "share rate limit check failed");
    return null;
  } finally {
    clearTimeout(timer);
  }
}
