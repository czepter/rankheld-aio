import { componentLogger } from "#server/infra/logger";
import { getRateLimiter } from "#server/utils/rate-limiter";

const log = componentLogger("bingRateLimit");

/**
 * What one user may send to Bing per project and hour. A submission spends
 * the site's daily quota; it does not belong in a loop.
 */
export const BING_SUBMIT_LIMIT = { perHour: 30 } as const;

const WINDOW_SECONDS = 60 * 60;

/**
 * Seconds to wait when the user is over the limit for this project, otherwise
 * null. Counted per user and project, so asking about a project that is not
 * the caller's can only use up the caller's own allowance. Fails open: the
 * service still bounds every request through the quota.
 */
export async function bingSubmitRetryAfterSeconds(
  userId: string,
  projectCuid: string,
): Promise<number | null> {
  try {
    const limiter = await getRateLimiter();
    const { allowed } = await limiter.checkRateLimit(
      `bing:submit:${userId}:${projectCuid}`,
      1,
      BING_SUBMIT_LIMIT.perHour,
      WINDOW_SECONDS,
    );
    return allowed
      ? null
      : Math.ceil(WINDOW_SECONDS / BING_SUBMIT_LIMIT.perHour);
  } catch (error) {
    log.warn({ err: error }, "bing submit rate limit check failed");
    return null;
  }
}
