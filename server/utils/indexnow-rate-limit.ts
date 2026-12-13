import { componentLogger } from "#server/infra/logger";
import { getRateLimiter } from "#server/utils/rate-limiter";

const log = componentLogger("indexnowRateLimit");

/**
 * What one user may do to one project per hour. A submission is a request to
 * the search engines and a verify is up to two fetches of the user's own site;
 * neither belongs in a loop.
 */
export const INDEXNOW_LIMITS = {
  submit: { perHour: 30 },
  verify: { perHour: 30 },
} as const;

export type IndexNowLimited = keyof typeof INDEXNOW_LIMITS;

const WINDOW_SECONDS = 60 * 60;

/**
 * Seconds to wait when the user is over the limit for this project, otherwise
 * null. Counted per user and project, so asking about a project that is not
 * the caller's can only use up the caller's own allowance. Fails open: the
 * services still bound every request.
 */
export async function indexNowRetryAfterSeconds(
  kind: IndexNowLimited,
  userId: string,
  projectCuid: string,
): Promise<number | null> {
  const { perHour } = INDEXNOW_LIMITS[kind];
  try {
    const limiter = await getRateLimiter();
    const { allowed } = await limiter.checkRateLimit(
      `indexnow:${kind}:${userId}:${projectCuid}`,
      1,
      perHour,
      WINDOW_SECONDS,
    );
    return allowed ? null : Math.ceil(WINDOW_SECONDS / perHour);
  } catch (error) {
    log.warn({ err: error, kind }, "indexnow rate limit check failed");
    return null;
  }
}
