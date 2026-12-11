import { componentLogger } from "#server/infra/logger";
import { getRateLimiter } from "#server/utils/rate-limiter";

const log = componentLogger("mcpRateLimit");

/**
 * Requests per user and minute on `/api/mcp`. Counted per user, not per
 * credential, so creating more keys or connecting more clients adds nothing.
 */
export const MCP_REQUESTS_PER_MINUTE = 300;
const WINDOW_SECONDS = 60;

/**
 * Seconds to wait when `userId` is over the limit, otherwise null. Fails open:
 * the spend limit still guards paid tools when the counter is unavailable.
 */
export async function mcpRetryAfterSeconds(
  userId: string,
): Promise<number | null> {
  try {
    const limiter = await getRateLimiter();
    const { allowed } = await limiter.checkRateLimit(
      `mcp:${userId}`,
      1,
      MCP_REQUESTS_PER_MINUTE,
      WINDOW_SECONDS,
    );
    return allowed ? null : Math.ceil(WINDOW_SECONDS / MCP_REQUESTS_PER_MINUTE);
  } catch (error) {
    log.warn({ err: error }, "mcp rate limit check failed");
    return null;
  }
}
